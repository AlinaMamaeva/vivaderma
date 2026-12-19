import type Stripe from 'stripe'
import { prisma } from '../config/database.js'
import { stripeClient, stripeConfiguration } from '../config/stripe.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { OrderSubmission } from '../schemas/orders.js'
import type { CartOwner } from './cart.js'
import { claimFinancialDispatch, financialDispatchState, flagFinancialReview } from './financial-dispatch.js'
import { confirmPaidOrder, createOrder, findExistingCheckout, guestAccess, lockOrder, prepareStripeReview, releaseReservations, transitionOrder } from './orders.js'

const second = 1000
const minute = 60 * second
const createMargin = 31 * minute

export function stripeId(value: string | { id: string } | null) {
  return typeof value === 'string' ? value : value?.id
}

export type PaymentWithOrder = Prisma.PaymentGetPayload<{ include: { order: { include: { items: true } } } }>
export async function loadPayment(orderId: string) {
  return prisma.payment.findUnique({ where: { orderId }, include: {
    order: { include: { items: { orderBy: { productId: 'asc' } } } },
  } })
}

export function recordPaymentEvent(db: Prisma.TransactionClient, paymentId: string, sourceKey: string, type: string) {
  return db.paymentEvent.createMany({ data: { paymentId, sourceKey, type }, skipDuplicates: true })
}

function verifyMode(payment: { live: boolean }, live = stripeConfiguration().live) {
  if (payment.live !== live) throw new HttpError(409, 'STRIPE_MODE_MISMATCH', 'The Stripe account mode does not match this payment.')
}

function matchesSession(payment: PaymentWithOrder, session: Stripe.Checkout.Session) {
  return session.metadata?.orderId === payment.orderId
    && session.client_reference_id === payment.orderId && session.mode === 'payment'
    && session.livemode === payment.live && session.currency === 'usd'
    && session.amount_total === payment.amountCents
    && (!payment.stripeSessionId || payment.stripeSessionId === session.id)
    && (!payment.stripeIntentId || payment.stripeIntentId === stripeId(session.payment_intent))
}

function checkoutUrl(session: Stripe.Checkout.Session) {
  if (!session.url) return null
  const url = new URL(session.url)
  if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) return null
  return url.toString()
}

async function markReview(payment: PaymentWithOrder, key: string) {
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, payment.orderId)
    await tx.payment.update({ where: { id: payment.id }, data: { needsReview: true } })
    await recordPaymentEvent(tx, payment.id, key, 'RECONCILIATION_REQUIRED')
  })
}

async function observeSession(payment: PaymentWithOrder, session: Stripe.Checkout.Session) {
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, payment.orderId)
    const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } })
    if (current.stripeSessionId && current.stripeSessionId !== session.id) throw new Error('Multiple Stripe sessions for one order.')
    if (current.state === 'PAID' || current.state === 'EXPIRED') return
    await tx.payment.update({ where: { id: payment.id }, data: {
      stripeSessionId: session.id, stripeIntentId: stripeId(session.payment_intent), sessionUrl: checkoutUrl(session),
      state: session.status === 'open' ? 'OPEN' : current.state,
    } })
    await recordPaymentEvent(tx, payment.id, 'session:' + session.id, 'HOSTED_CHECKOUT_CREATED')
  })
}

export async function closeStripeReservation(payment: PaymentWithOrder, reason: string, adminId?: string, expired = true, requireUnsent = false) {
  await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, payment.orderId)
    if (order.paymentStatus === 'PAID' || order.paymentStatus === 'REFUNDED') throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid.')
    if (order.status !== 'PENDING_PAYMENT') return
    if (requireUnsent) {
      const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } })
      if (current.state !== 'CREATING' || current.stripeSessionId || current.stripeIntentId || current.needsReview
        || await financialDispatchState(tx, payment.id, 'checkout') !== 'unsent') return
    }
    await releaseReservations(tx, order.id)
    await tx.payment.update({ where: { id: payment.id }, data: { state: 'EXPIRED', sessionUrl: null, needsReview: false } })
    await recordPaymentEvent(tx, payment.id, expired ? 'expired' : 'cancelled', expired ? 'SESSION_EXPIRED' : 'SESSION_CANCELLED')
    await transitionOrder(tx, order, expired ? 'EXPIRED' : 'CANCELLED', reason, adminId)
  })
}

export type ReconciliationGuard = () => Promise<void>

export async function postStripeTaxSale(payment: PaymentWithOrder, assertHeld?: ReconciliationGuard) {
  if (payment.stripeTaxSaleId || payment.state !== 'PAID') return
  verifyMode(payment)
  await assertHeld?.()
  if (!await claimFinancialDispatch(prisma, payment.id, 'tax-sale')) {
    const current = await loadPayment(payment.orderId)
    if (!current?.stripeTaxSaleId && await financialDispatchState(prisma, payment.id, 'tax-sale') === 'unknown') {
      await flagFinancialReview(payment.id, 'tax-sale')
    }
    return
  }
  await assertHeld?.()
  const sale = await stripeClient().tax.transactions.createFromCalculation({
    calculation: payment.stripeTaxId, reference: payment.orderId,
  }, { idempotencyKey: 'vd-tax-sale-' + payment.orderId })
  await prisma.payment.updateMany({ where: { id: payment.id, stripeTaxSaleId: null }, data: { stripeTaxSaleId: sale.id } })
}

export async function processStripeSession(session: Stripe.Checkout.Session, source: string, paidAt = new Date(), cancel?: { reason: string; adminId?: string }, assertHeld?: ReconciliationGuard) {
  const orderId = session.metadata?.orderId
  if (!orderId || !/^[0-9a-f-]{36}$/i.test(orderId)) return
  const payment = await loadPayment(orderId)
  if (!payment) {
    if (session.metadata?.integration === 'vivaderma-shop') throw new Error('Viva Derma Stripe order is missing.')
    return
  }
  if (!matchesSession(payment, session)) {
    await markReview(payment, source)
    throw new HttpError(409, 'STRIPE_PAYMENT_MISMATCH', 'Stripe session needs reconciliation.')
  }
  if (session.status === 'complete' && session.payment_status === 'paid') {
    const intentId = stripeId(session.payment_intent)
    await assertHeld?.()
    const intent = intentId && await stripeClient().paymentIntents.retrieve(intentId)
    if (!intent || intent.status !== 'succeeded' || intent.metadata?.orderId !== orderId || intent.currency !== 'usd'
      || intent.livemode !== payment.live || intent.amount !== payment.amountCents || intent.amount_received !== payment.amountCents) {
      await markReview(payment, source)
      throw new HttpError(409, 'STRIPE_PAYMENT_MISMATCH', 'Stripe payment needs reconciliation.')
    }
    try {
      await confirmPaidOrder(orderId, undefined, { sessionId: session.id, intentId: intent.id, live: payment.live, paidAt })
    } catch (error) {
      await markReview(payment, source)
      throw error
    }
    await recordPaymentEvent(prisma, payment.id, 'settled:' + intent.id, 'PAYMENT_CONFIRMED')
    const updated = await loadPayment(orderId)
    if (updated) await postStripeTaxSale(updated, assertHeld)
    return
  }
  if (session.status === 'expired' && session.payment_status !== 'paid') {
    // A canonical paid payment is never released, even if an expiration event arrives late.
    const intentId = stripeId(session.payment_intent)
    if (intentId && payment.state !== 'PAID') {
      await assertHeld?.()
      const intent = await stripeClient().paymentIntents.retrieve(intentId)
      if (['processing', 'succeeded', 'requires_capture'].includes(intent.status)) {
        await markReview(payment, source)
        throw new HttpError(409, 'STRIPE_PAYMENT_PENDING', 'Stripe has not resolved the payment.')
      }
    }
    if (payment.state !== 'PAID') await closeStripeReservation(payment, cancel?.reason ?? 'Stripe Checkout session expired', cancel?.adminId, !cancel)
    return
  }
  if (session.status === 'complete') {
    await markReview(payment, source)
    throw new HttpError(409, 'STRIPE_PAYMENT_PENDING', 'Stripe has not confirmed the payment.')
  }
  await observeSession(payment, session)
}

export async function processStripeDecline(intentId: string, orderId: string, source: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return
  const intent = await stripeClient().paymentIntents.retrieve(intentId)
  const payment = await loadPayment(orderId)
  if (!payment || intent.status !== 'requires_payment_method' || intent.metadata?.orderId !== orderId || intent.livemode !== payment.live
    || intent.currency !== 'usd' || intent.amount !== payment.amountCents || (payment.stripeIntentId && payment.stripeIntentId !== intent.id)) return
  await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId)
    if (order.status !== 'PENDING_PAYMENT') return
    const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } })
    if (current.stripeIntentId && current.stripeIntentId !== intent.id) return
    await tx.payment.update({ where: { id: payment.id }, data: { stripeIntentId: intent.id } })
    const seen = await tx.paymentEvent.findUnique({ where: { paymentId_sourceKey: { paymentId: payment.id, sourceKey: source } } })
    if (seen) return
    await tx.order.update({ where: { id: orderId }, data: { paymentStatus: 'FAILED' } })
    await recordPaymentEvent(tx, payment.id, source, 'PAYMENT_DECLINED')
    await tx.orderStatusHistory.create({ data: {
      orderId, status: order.status, payment: 'FAILED', reason: 'Stripe declined a payment attempt; checkout remains available.',
    } })
  })
}

function createSession(payment: PaymentWithOrder) {
  const order = payment.order
  const path = payment.frontendOrigin + '/checkout/payment/' + order.id
  const productLines: Stripe.Checkout.SessionCreateParams.LineItem[] = order.items.map(({ name, unitPriceCents, quantity }) => ({
    price_data: { currency: 'usd', unit_amount: unitPriceCents, product_data: { name } }, quantity,
  }))
  for (const [name, amount] of [['Shipping', order.shippingCents], ['Sales tax', order.taxCents]] as const) {
    if (amount > 0) productLines.push({ price_data: { currency: 'usd', unit_amount: amount, product_data: { name } }, quantity: 1 })
  }
  // Stripe allows 100 lines. For a very large cart the order retains the itemized breakdown.
  const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = productLines.length <= 100 ? productLines : [
    { price_data: { currency: 'usd', unit_amount: order.subtotalCents, product_data: { name: `Viva Derma merchandise · ${order.number}` } }, quantity: 1 },
    ...productLines.slice(order.items.length),
  ]
  return stripeClient().checkout.sessions.create({
    mode: 'payment', allowed_payment_method_types: ['card'], client_reference_id: order.id, metadata: { orderId: order.id, integration: 'vivaderma-shop' },
    payment_intent_data: { metadata: { orderId: order.id, integration: 'vivaderma-shop' } }, customer_email: order.email,
    success_url: path + '?returned=success', cancel_url: path + '?returned=cancel',
    expires_at: Math.floor(payment.expiresAt.getTime() / second), line_items,
  }, { idempotencyKey: 'vd-checkout-' + order.id })
}

async function discoverSession(payment: PaymentWithOrder, assertHeld?: ReconciliationGuard) {
  // Discover an accepted request whose response was lost. Absence is not
  // evidence that a dispatched request was rejected.
  let found: Stripe.Checkout.Session | undefined
  let scanned = 0
  await assertHeld?.()
  for await (const session of stripeClient().checkout.sessions.list({
    created: { gte: Math.floor(payment.createdAt.getTime() / second) - 300, lte: Math.floor(payment.expiresAt.getTime() / second) + 300 },
    limit: 100,
  })) {
    await assertHeld?.()
    if (++scanned > 500) throw new Error('Stripe session discovery exceeded the reconciliation scan limit.')
    if (session.metadata?.orderId !== payment.orderId) continue
    if (found && found.id !== session.id) {
      await markReview(payment, 'multiple-sessions')
      throw new Error('Multiple Stripe checkout sessions need review.')
    }
    found = session
  }
  // An empty or exhausted provider scan is not permission to release local
  // stock after the reconciliation session has been lost.
  await assertHeld?.()
  return found
}

export async function resumeStripeSession(payment: PaymentWithOrder, allowCreation: boolean, assertHeld?: ReconciliationGuard) {
  verifyMode(payment)
  if (payment.state === 'EXPIRED' || payment.state === 'PAID') return null
  let session: Stripe.Checkout.Session | undefined
  if (payment.stripeSessionId) {
    await assertHeld?.()
    session = await stripeClient().checkout.sessions.retrieve(payment.stripeSessionId)
  } else {
    const claimed = allowCreation && await prisma.$transaction(async tx => {
      const order = await lockOrder(tx, payment.orderId)
      const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } })
      if (order.status !== 'PENDING_PAYMENT' || current.state !== 'CREATING' || current.stripeSessionId || current.stripeIntentId || current.needsReview
        || Date.now() + createMargin >= current.expiresAt.getTime()) return false
      return claimFinancialDispatch(tx, payment.id, 'checkout')
    })
    if (claimed) {
      await assertHeld?.()
      session = await createSession(payment)
    } else {
      const dispatch = payment.state !== 'CREATING' || payment.stripeIntentId ? 'unknown' : await financialDispatchState(prisma, payment.id, 'checkout')
      const pastDeadline = Date.now() >= payment.expiresAt.getTime() + 5 * minute
      if (dispatch === 'unsent' && pastDeadline && !payment.needsReview) {
        await assertHeld?.()
        await closeStripeReservation(payment, 'Stripe session was not dispatched before the deadline', undefined, true, true)
      } else if (dispatch !== 'unsent') {
        session = await discoverSession(payment, assertHeld)
        if (!session && pastDeadline) await flagFinancialReview(payment.id, 'checkout')
      }
    }
  }
  if (session?.status === 'open' && Date.now() > payment.expiresAt.getTime()) {
    if (!matchesSession(payment, session)) {
      await markReview(payment, 'expire-mismatch:' + session.id)
      throw new Error('Cannot expire a mismatched Stripe session.')
    }
    await assertHeld?.()
    try {
      session = await stripeClient().checkout.sessions.expire(session.id, {}, { idempotencyKey: 'vd-expire-' + payment.id })
    } catch {
      await assertHeld?.()
      session = await stripeClient().checkout.sessions.retrieve(session.id)
    }
  }
  if (session) await processStripeSession(session, 'reconcile:' + session.id, new Date(), undefined, assertHeld)
  return session?.status === 'open' ? checkoutUrl(session) : null
}

export async function startStripeCheckout(owner: CartOwner, input: OrderSubmission) {
  const config = stripeConfiguration()
  if (!config.enabled || !config.frontendOrigin) throw new HttpError(503, 'STRIPE_UNAVAILABLE', 'Stripe Checkout is unavailable.')
  let id = await findExistingCheckout(owner, input)
  if (!id) {
    const preview = await prepareStripeReview(owner, input.checkout)
    if (preview.quote.blocked || !preview.tax) throw new HttpError(409, 'ORDER_UNAVAILABLE', preview.quote.blocked ?? 'Tax is unavailable.')
    if (input.reviewed !== preview.quote.reviewed) throw new HttpError(409, 'REVIEW_CHANGED', 'The order total changed. Review and confirm it again.')
    const order = await createOrder(owner, input, { basis: preview.quote.basis, tax: preview.tax, origin: config.frontendOrigin, live: config.live })
    id = order.id
  }
  const payment = await loadPayment(id)
  if (!payment) throw new HttpError(409, 'PAYMENT_NOT_FOUND', 'A payment is unavailable for this order.')
  try {
    const url = await resumeStripeSession(payment, true)
    return { id, url, guestToken: guestAccess(owner, id) }
  } catch {
    // The durable dispatch can be reconciled from the status page without another create request.
    return { id, url: null, guestToken: guestAccess(owner, id) }
  }
}

export async function cancelStripeCheckout(payment: PaymentWithOrder, reason: string, adminId?: string) {
  verifyMode(payment)
  if (payment.state === 'EXPIRED') return
  if (payment.state === 'PAID') throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid.')
  if (!payment.stripeSessionId) {
    await resumeStripeSession(payment, false)
    const current = await loadPayment(payment.orderId)
    if (current?.state === 'EXPIRED') return
    if (!current?.stripeSessionId) throw new HttpError(409, 'SESSION_PENDING', 'Stripe session creation is still being reconciled.')
    payment = current
  }
  const id = payment.stripeSessionId!
  let session = await stripeClient().checkout.sessions.retrieve(id)
  if (!matchesSession(payment, session)) {
    await markReview(payment, 'cancel-mismatch:' + id)
    throw new HttpError(409, 'STRIPE_PAYMENT_MISMATCH', 'Stripe session needs reconciliation.')
  }
  if (session.status === 'open') {
    try {
      session = await stripeClient().checkout.sessions.expire(id, {}, { idempotencyKey: 'vd-expire-' + payment.id })
    } catch {
      session = await stripeClient().checkout.sessions.retrieve(id)
    }
  }
  await processStripeSession(session, 'cancel:' + id, new Date(), { reason, adminId })
  if (session.status !== 'expired') throw new HttpError(409, 'SESSION_PENDING', 'Stripe could not close the session. Check its payment status.')
}

export async function paymentStatus(orderId: string) {
  const payment = await prisma.payment.findUnique({ where: { orderId }, select: {
    state: true, amountCents: true, refundedCents: true, needsReview: true, paidAt: true, expiresAt: true,
    order: { select: { id: true, number: true, status: true, paymentStatus: true, method: true,
      subtotalCents: true, shippingCents: true, taxCents: true, totalCents: true, currency: true,
      items: { select: { name: true, quantity: true, lineTotalCents: true }, orderBy: { productId: 'asc' } },
    } },
  } })
  if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.')
  return payment
}
