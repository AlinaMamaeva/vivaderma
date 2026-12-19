import { requireStep } from './staff.js'
import { randomUUID } from 'node:crypto'
import type Stripe from 'stripe'
import { prisma } from '../config/database.js'
import { stripeClient, stripeConfiguration } from '../config/stripe.js'
import { HttpError } from '../middleware/errors.js'
import { lockOrder } from './orders.js'
import { claimFinancialDispatch, financialDispatchReady, financialDispatchState, flagFinancialReview } from './financial-dispatch.js'
import { loadPayment, postStripeTaxSale, processStripeSession, recordPaymentEvent, stripeId, type ReconciliationGuard } from './stripe-payments.js'

function refundState(status: string | null) {
  if (status === 'succeeded') return 'SUCCEEDED' as const
  if (status === 'failed') return 'FAILED' as const
  if (status === 'canceled') return 'CANCELED' as const
  return 'PENDING' as const
}

export async function requestStripeRefund(orderId: string, adminId: string, input: { cents: number; reason: string; requestKey: string }, sessionId: string) {
  const config = stripeConfiguration()
  if (!config.configured) throw new HttpError(503, 'STRIPE_UNAVAILABLE', 'Stripe refunds are unavailable.')
  const refund = await prisma.$transaction(async (tx) => {
    await requireStep(tx, adminId, sessionId, 'refund')
    const order = await lockOrder(tx, orderId)
    const payment = await tx.payment.findUnique({ where: { orderId } })
    if (!payment || payment.state !== 'PAID' || !payment.stripeIntentId || payment.live !== config.live || !['PAID', 'REFUNDED'].includes(order.paymentStatus)) {
      throw new HttpError(409, 'REFUND_UNAVAILABLE', 'This order has no eligible Stripe payment.')
    }
    const key = { paymentId: payment.id, requestKey: input.requestKey }
    const existing = await tx.refund.findUnique({ where: { paymentId_requestKey: key } })
    if (existing) {
      if (existing.amountCents !== input.cents || existing.reason !== input.reason) throw new HttpError(409, 'REFUND_KEY_USED', 'Use a new request for changes to the refund.')
      return existing
    }
    if (await tx.refund.findFirst({ where: { paymentId: payment.id, state: { in: ['REQUESTED', 'PENDING'] } } })) {
      throw new HttpError(409, 'REFUND_PENDING', 'Resolve the pending refund before requesting another refund.')
    }
    const amount = await tx.refund.aggregate({
      where: { paymentId: payment.id, state: { in: ['REQUESTED', 'PENDING', 'SUCCEEDED'] } }, _sum: { amountCents: true },
    })
    if (input.cents > payment.amountCents - (amount._sum.amountCents ?? 0)) throw new HttpError(409, 'REFUND_AMOUNT', 'The refund exceeds the remaining refundable amount.')
    const refund = await tx.refund.create({ data: { ...key, amountCents: input.cents, reason: input.reason, adminId } })
    await tx.adminStatusChange.create({ data: {
      resource: 'REFUND', recordId: refund.id, adminId, previousStatus: 'NONE', nextStatus: 'REQUESTED', changedFields: ['amountCents', 'reason'],
    } })
    await recordPaymentEvent(tx, payment.id, 'refund-request:' + refund.id, 'REFUND_REQUESTED')
    await tx.paymentEvent.create({ data: { paymentId: payment.id, ...financialDispatchReady('refund:' + refund.id) } })
    return refund
  })
  try { await sendStripeRefund(refund.id) } catch { /* Durable request is recovered by reconciliation. */ }
  return { id: refund.id }
}

export async function sendStripeRefund(id: string, assertHeld?: ReconciliationGuard) {
  const refund = await prisma.refund.findUnique({ where: { id }, include: { payment: true } })
  if (!refund || !['REQUESTED', 'PENDING'].includes(refund.state)) return
  const intentId = refund.payment.stripeIntentId
  if (!intentId || refund.payment.live !== stripeConfiguration().live) return
  if (refund.stripeRefundId) {
    await processStripeRefund(refund.stripeRefundId, 'refund-reconcile', assertHeld)
    return
  }
  const stripe = stripeClient()
  const operation = 'refund:' + id
  await assertHeld?.()
  if (!await claimFinancialDispatch(prisma, refund.paymentId, operation)) {
    // Search for the outcome of the original request, including legacy obligations.
    let found: Stripe.Refund | undefined
    let scanned = 0
    await assertHeld?.()
    for await (const remote of stripe.refunds.list({ payment_intent: intentId, limit: 100 })) {
      await assertHeld?.()
      if (++scanned > 500) throw new Error('Stripe refund discovery exceeded the reconciliation scan limit.')
      if (remote.metadata?.refundId === id) {
        if (found && found.id !== remote.id) {
          await flagFinancialReview(refund.paymentId, operation)
          throw new Error('Multiple Stripe refunds match the same request.')
        }
        found = remote
      }
    }
    await assertHeld?.()
    if (found) await processStripeRefund(found.id, 'refund-recovered', assertHeld)
    else if (await financialDispatchState(prisma, refund.paymentId, operation) === 'unknown') {
      await flagFinancialReview(refund.paymentId, operation)
    }
    return
  }
  await assertHeld?.()
  const remote = await stripe.refunds.create({
    payment_intent: intentId, amount: refund.amountCents,
    metadata: { orderId: refund.payment.orderId, refundId: refund.id },
  }, { idempotencyKey: 'vd-refund-' + refund.id })
  await prisma.refund.updateMany({ where: { id, stripeRefundId: null }, data: { stripeRefundId: remote.id } })
}

export async function postStripeTaxReversal(id: string, assertHeld?: ReconciliationGuard) {
  let refund = await prisma.refund.findUnique({ where: { id }, include: { payment: true } })
  if (!refund || refund.state !== 'SUCCEEDED' || refund.stripeReversalId || refund.payment.live !== stripeConfiguration().live) return
  if (!refund.payment.stripeTaxSaleId) {
    const payment = await loadPayment(refund.payment.orderId)
    if (payment) await postStripeTaxSale(payment, assertHeld)
    refund = await prisma.refund.findUniqueOrThrow({ where: { id }, include: { payment: true } })
  }
  if (!refund.payment.stripeTaxSaleId) return // The unresolved sale remains visible in reconciliation.
  await assertHeld?.()
  const operation = 'tax-reversal:' + id
  if (!await claimFinancialDispatch(prisma, refund.paymentId, operation)) {
    const current = await prisma.refund.findUniqueOrThrow({ where: { id } })
    if (!current.stripeReversalId && await financialDispatchState(prisma, refund.paymentId, operation) === 'unknown') {
      await flagFinancialReview(refund.paymentId, operation)
    }
    return
  }
  await assertHeld?.()
  const reversal = await stripeClient().tax.transactions.createReversal({
    original_transaction: refund.payment.stripeTaxSaleId,
    ...(refund.amountCents === refund.payment.amountCents ? { mode: 'full' } : { mode: 'partial', flat_amount: -refund.amountCents }),
    reference: refund.id,
  }, { idempotencyKey: 'vd-tax-refund-' + refund.id })
  await prisma.refund.updateMany({ where: { id, stripeReversalId: null }, data: { stripeReversalId: reversal.id } })
}

export async function processStripeRefund(refundId: string, sourceKey: string, assertHeld?: ReconciliationGuard) {
  const stripe = stripeClient()
  await assertHeld?.()
  const remote = await stripe.refunds.retrieve(refundId)
  const intentId = stripeId(remote.payment_intent)
  if (!intentId) return
  let payment = await prisma.payment.findUnique({ where: { stripeIntentId: intentId } })
  if (!payment || payment.state !== 'PAID') {
    await assertHeld?.()
    const intent = await stripe.paymentIntents.retrieve(intentId)
    const orderId = intent.metadata?.orderId
    if (!orderId || !/^[0-9a-f-]{36}$/i.test(orderId) || !await loadPayment(orderId)) return
    await assertHeld?.()
    const sessions = await stripe.checkout.sessions.list({ payment_intent: intentId, limit: 10 })
    const session = sessions.data.find((item) => item.metadata?.orderId === orderId)
    if (!session) throw new Error('Refund arrived before its Checkout session.')
    await processStripeSession(session, 'refund-payment:' + remote.id, new Date(), undefined, assertHeld)
    payment = await prisma.payment.findUnique({ where: { stripeIntentId: intentId } })
  }
  if (!payment || payment.state !== 'PAID' || payment.live !== stripeConfiguration().live || remote.currency !== 'usd'
    || remote.amount <= 0 || remote.amount > payment.amountCents || (remote.metadata?.orderId && remote.metadata.orderId !== payment.orderId)) {
    throw new Error('Refund does not match a verified payment.')
  }
  const paid = payment
  const state = refundState(remote.status)
  const id = await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, paid.orderId)
    let row = await tx.refund.findUnique({ where: { stripeRefundId: remote.id } })
    if (!row && remote.metadata?.refundId && /^[0-9a-f-]{36}$/i.test(remote.metadata.refundId)) {
      row = await tx.refund.findUnique({ where: { id: remote.metadata.refundId } })
      if (!row) throw new Error('Stripe refund request could not be located.')
    }
    if (row && (row.paymentId !== paid.id || row.amountCents !== remote.amount || (row.stripeRefundId && row.stripeRefundId !== remote.id))) {
      throw new Error('Stripe refund does not match its request.')
    }
    if (row && ['SUCCEEDED', 'FAILED', 'CANCELED'].includes(row.state) && row.state !== state) return row.id
    const saved = row ? await tx.refund.update({ where: { id: row.id }, data: { stripeRefundId: remote.id, state } })
      : await tx.refund.create({ data: {
        paymentId: paid.id, requestKey: randomUUID(), stripeRefundId: remote.id, state, amountCents: remote.amount,
        reason: 'Refund recorded in Stripe',
      } })
    if (state === 'SUCCEEDED' && row?.state !== 'SUCCEEDED') {
      await tx.paymentEvent.create({ data: { paymentId: paid.id, ...financialDispatchReady('tax-reversal:' + saved.id) } })
    }
    const sum = await tx.refund.aggregate({ where: { paymentId: paid.id, state: 'SUCCEEDED' }, _sum: { amountCents: true } })
    const refundedCents = sum._sum.amountCents ?? 0
    if (refundedCents > paid.amountCents) throw new Error('Refund total exceeds the payment.')
    await tx.payment.update({ where: { id: paid.id }, data: { refundedCents } })
    if (refundedCents === paid.amountCents && order.paymentStatus !== 'REFUNDED') {
      await tx.order.update({ where: { id: order.id }, data: { paymentStatus: 'REFUNDED' } })
      await tx.orderStatusHistory.create({ data: {
        orderId: order.id, status: order.status, payment: 'REFUNDED', reason: 'Stripe confirmed a full financial refund.',
      } })
    }
    await recordPaymentEvent(tx, paid.id, `${sourceKey}:${remote.id}:${state}`, 'REFUND_' + state)
    return saved.id
  })
  if (state === 'SUCCEEDED') await postStripeTaxReversal(id, assertHeld)
}
