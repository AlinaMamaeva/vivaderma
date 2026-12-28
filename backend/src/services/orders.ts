import { customerDelivery, pickupAvailable, pickupNotice } from './store-delivery.js'
import { enqueueSms } from './sms-queue.js'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import { stripeConfiguration } from '../config/stripe.js'
import { calculateStripeTax, type TaxQuote } from './stripe-tax.js'
import { environment } from '../config/environment.js'
import type { OrderStatus, Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { CheckoutDraft, OrderFilters, OrderSubmission, OrderTransition } from '../schemas/orders.js'
import { cartAvailable, guestCartLifetimeMs, lockCart, whereCartOwner, type CartOwner } from './cart.js'
import { lockProducts, reservedStock, setStock } from './inventory.js'
import { financialDispatchReady } from './financial-dispatch.js'
import { developmentCheckout, shippingSettings, taxFor } from './shipping.js'

function digest(input: string) {
  return createHash('sha256').update(input).digest('hex')
}
export function guestAccess(owner: CartOwner, id: string) {
  return 'guestToken' in owner ? createHmac('sha256', owner.guestToken).update('shop-order:' + id).digest('hex') : undefined
}
function guestOrderAccessFilter(id: string, token: string): Prisma.OrderWhereInput {
  // The separately saved bearer code and the cart-derived code share the same
  // order-scoped lifetime. This does not expire or reconcile the order itself.
  return { id, guestDigest: digest(token), userId: null, createdAt: { gt: new Date(Date.now() - guestCartLifetimeMs) } }
}
const summaryFields = {
  id: true, number: true, status: true, paymentStatus: true, method: true, tracking: true, carrier: true,
  payment: { select: { paidAt: true, amountCents: true, refundedCents: true, state: true } },
  totalCents: true, currency: true, createdAt: true, expiresAt: true,
  items: { select: { name: true, quantity: true, unitPriceCents: true, lineTotalCents: true }, orderBy: { productId: 'asc' } },
} satisfies Prisma.OrderSelect
const adminDetails = { ...summaryFields, fullName: true, email: true, phone: true, instructions: true, pickupInstructions: true, address: true,
  subtotalCents: true, shippingCents: true, taxCents: true,
  payment: { select: {
    ...summaryFields.payment.select, live: true, needsReview: true, stripeIntentId: true, stripeSessionId: true, stripeTaxSaleId: true,
    events: { select: { id: true, type: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
    refunds: { select: { id: true, amountCents: true, reason: true, state: true, createdAt: true, stripeRefundId: true }, orderBy: { createdAt: 'desc' } },
  } },
  items: { orderBy: { productId: 'asc' }, select: { ...summaryFields.items.select, sku: true } },
  history: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, status: true, payment: true, reason: true, adminId: true, createdAt: true } },
} satisfies Prisma.OrderSelect

const cartLines = (db: Prisma.TransactionClient, id: string) => db.cartItem.findMany({
  where: { cartId: id }, orderBy: { productId: 'asc' },
  include: { product: { select: { id: true, sku: true, name: true, status: true, priceCents: true, stock: true, stripeTaxCode: true } } },
})

async function quote(db: Prisma.TransactionClient, id: string | null, input: CheckoutDraft, stripe = false, stripeTax?: number) {
  const settings = await shippingSettings(db)
  const rows = id ? await cartLines(db, id) : []
  const reserved = await reservedStock(db, rows.map(({ productId }) => productId))
  const items = rows.map(({ product, quantity, quotedPriceCents, revision }) => ({
    productId: product.id, cartLineVersion: revision, sku: product.sku, taxCode: product.stripeTaxCode, name: product.status === 'ACTIVE' ? product.name : 'Unavailable product',
    quantity, unitPriceCents: product.status === 'ACTIVE' ? product.priceCents : 0,
    lineTotalCents: product.status === 'ACTIVE' ? quantity * product.priceCents : 0,
    priceChanged: product.status === 'ACTIVE' && product.priceCents !== quotedPriceCents,
    available: product.status === 'ACTIVE' && quantity <= product.stock - (reserved.get(product.id) ?? 0),
  }))
  const subtotalCents = items.filter((item) => item.available).reduce((total, row) => total + row.lineTotalCents, 0)
  const shippingConfigured = input.method === 'PICKUP'
    ? pickupAvailable(settings)
    : settings.shippingEnabled && settings.flatRateCents !== null && settings.regions.includes(input.address.state)
  const shippingCents = !shippingConfigured ? null : input.method === 'PICKUP'
    || (settings.freeThresholdCents !== null && subtotalCents >= settings.freeThresholdCents) ? 0 : settings.flatRateCents
  const taxCents = shippingCents === null ? null : stripe ? stripeTax ?? null : taxFor(subtotalCents, shippingCents)
  const totalCents = shippingCents === null || taxCents === null ? null : subtotalCents + shippingCents + taxCents
  const blocked = !items.length ? 'Your cart is empty.'
    : items.some((item) => !item.available) ? 'Some products are unavailable in the requested quantities. Update your cart.'
    : !shippingConfigured ? (input.method === 'PICKUP' ? 'Local pickup is unavailable.' : 'Shipping is unavailable for this address.')
    : !stripe && !developmentCheckout() ? 'Live ordering is unavailable until payment and tax services are connected.'
    : totalCents === null ? 'Checkout tax configuration is missing.'
    : totalCents > 2147483647 ? 'This order exceeds the maximum total.'
    : null
  const pickup = input.method === 'PICKUP' && shippingConfigured ? {
    address: settings.pickupAddress, instructions: settings.pickupInstructions,
  } : null
  const basis = digest(JSON.stringify({ id, input, items, subtotalCents, shippingCents, pickup }))
  const reviewed = !blocked ? digest(JSON.stringify({ basis, taxCents })) : null
  return { basis, items, subtotalCents, shippingCents, taxCents, totalCents, reviewed, blocked, pickup, currency: 'USD' as const }
}

export async function checkoutOptions() {
  const settings = await shippingSettings()
  const stripe = stripeConfiguration().enabled
  return {
    shippingEnabled: settings.shippingEnabled, pickupEnabled: pickupAvailable(settings),
    flatRateCents: settings.shippingEnabled ? settings.flatRateCents : null,
    freeThresholdCents: settings.shippingEnabled ? settings.freeThresholdCents : null,
    development: developmentCheckout() && !stripe, ...(stripe ? { stripe: true } : {}),
  }
}

export async function prepareStripeReview(owner: CartOwner, input: CheckoutDraft) {
  const base = await prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({ where: whereCartOwner(owner) })
    return quote(tx, cart && cartAvailable(cart) ? cart.id : null, input, true)
  }, { isolationLevel: 'RepeatableRead' })
  if (!base.items.length || base.items.some(({ available }) => !available) || base.shippingCents === null) {
    return { quote: base, tax: null }
  }
  if (base.subtotalCents + base.shippingCents > 2147483647) {
    return { quote: { ...base, blocked: 'This order exceeds the maximum total.' }, tax: null }
  }
  const tax = await calculateStripeTax(input, base.pickup?.address ?? null, base.items, base.subtotalCents, base.shippingCents)
  const totalCents = base.subtotalCents + base.shippingCents + tax.cents
  const blocked = totalCents < 50 ? 'This order is below the minimum card payment total.'
    : totalCents > 99999999 ? 'This order exceeds the maximum card payment total.' : null
  return { quote: { ...base, taxCents: tax.cents, totalCents, blocked,
    reviewed: blocked ? null : digest(JSON.stringify({ basis: base.basis, taxCents: tax.cents })),
  }, tax }
}

export async function reviewOrder(owner: CartOwner, input: CheckoutDraft) {
  if (stripeConfiguration().enabled) {
    try {
      return publicQuote((await prepareStripeReview(owner, input)).quote)
    } catch (error) {
      if (!(error instanceof HttpError) || error.code !== 'STRIPE_TAX_UNAVAILABLE') throw error
      return prisma.$transaction(async (tx) => {
        const cart = await tx.cart.findUnique({ where: whereCartOwner(owner) })
        const base = await quote(tx, cart && cartAvailable(cart) ? cart.id : null, input, true)
        return publicQuote({ ...base, blocked: error.message, reviewed: null })
      }, { isolationLevel: 'RepeatableRead' })
    }
  }
  return prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({ where: whereCartOwner(owner) })
    const result = await quote(tx, cart && cartAvailable(cart) ? cart.id : null, input)
    return publicQuote(result)
  }, { isolationLevel: 'RepeatableRead' })
}
function publicQuote({ items, pickup, basis: _basis, ...rest }: Awaited<ReturnType<typeof quote>>) {
  return { ...rest, pickup: pickup ? { instructions: pickupNotice } : null, items: items.map(({ sku: _sku, cartLineVersion: _version, taxCode: _taxCode, ...item }) => item) }
}
function missingOrder() {
  return new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.')
}
export async function lockOrder(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM shop_orders WHERE id = ${id}::uuid FOR UPDATE`
  const order = await tx.order.findUnique({ where: { id } })
  if (!order) throw missingOrder()
  return order
}

export async function transitionOrder(tx: Prisma.TransactionClient, order: Awaited<ReturnType<typeof lockOrder>>,
  status: OrderStatus, reason: string, adminId?: string, extras: { paid?: boolean; tracking?: string; carrier?: string } = {}) {
  const paymentStatus = extras.paid ? 'PAID' : order.paymentStatus
  const releaseCart = ['CANCELLED', 'EXPIRED', 'COMPLETED'].includes(status)
  await tx.order.update({ where: { id: order.id }, data: {
    status, paymentStatus, ...(releaseCart ? { activeCartId: null } : {}),
    tracking: extras.tracking, carrier: extras.carrier,
  } })
  await tx.orderStatusHistory.create({ data: { orderId: order.id, status, payment: paymentStatus, reason, adminId } })
  const smsEvent = paymentStatus !== 'PAID' ? undefined
    : extras.paid && order.paymentStatus !== 'PAID' ? 'ORDER_PAID'
      : status === 'SHIPPED' ? 'ORDER_SHIPPED'
        : status === 'READY_FOR_PICKUP' ? 'ORDER_PICKUP' : undefined
  if (smsEvent) await enqueueSms(tx, order.userId, smsEvent, order.id, 'order:' + order.id + ':' + smsEvent)
  if (adminId) await tx.adminStatusChange.create({ data: {
    resource: 'SHOP_ORDER', recordId: order.id, adminId, previousStatus: order.status, nextStatus: status,
    changedFields: extras.paid ? ['status', 'paymentStatus'] : extras.tracking ? ['status', 'tracking', 'carrier'] : ['status'],
  } })
}
export async function releaseReservations(tx: Prisma.TransactionClient, id: string, now = new Date()) {
  await tx.inventoryReservation.updateMany({ where: { orderId: id, releasedAt: null }, data: { releasedAt: now } })
}

export async function createOrder(owner: CartOwner, input: OrderSubmission,
  stripe?: { basis: string; tax: TaxQuote; live: boolean; origin: string }) {
  if (!stripe && (!developmentCheckout() || stripeConfiguration().enabled)) throw new HttpError(503, 'CHECKOUT_DISABLED', 'Live checkout is unavailable.')
  const { checkout, reviewed, idempotencyKey } = input
  const requestDigest = digest(JSON.stringify({ checkout, reviewed }))
  return prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, owner)
    if (!cart || !cartAvailable(cart)) throw new HttpError(409, 'CART_MISSING', 'Your cart is unavailable.')
    const existing = await tx.order.findUnique({
      where: { checkoutCartId_idempotencyKey: { checkoutCartId: cart.id, idempotencyKey } },
      select: { id: true, number: true, status: true, expiresAt: true, requestDigest: true },
    })
    if (existing) {
      if (existing.requestDigest !== requestDigest) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Start a new review before submitting changes.')
      const { requestDigest: _digest, ...result } = existing
      return { ...result, guestToken: guestAccess(owner, result.id) }
    }
    const pending = await tx.order.findUnique({ where: { activeCartId: cart.id }, select: { id: true } })
    if (pending) {
      const previous = await lockOrder(tx, pending.id)
      if (previous.status === 'PENDING_PAYMENT' && previous.expiresAt <= new Date() && !(await tx.payment.findUnique({ where: { orderId: previous.id }, select: { id: true } }))) {
        await releaseReservations(tx, previous.id)
        await transitionOrder(tx, previous, 'EXPIRED', 'Reservation expired')
      } else if (previous.activeCartId) {
        throw new HttpError(409, 'CHECKOUT_IN_PROGRESS', 'An order from this cart is already in progress.')
      }
    }
    const ids = (await cartLines(tx, cart.id)).map(({ productId }) => productId)
    await lockProducts(tx, ids)
    const current = await quote(tx, cart.id, checkout, !!stripe, stripe?.tax.cents)
    if (current.blocked || current.totalCents === null || current.shippingCents === null || current.taxCents === null) {
      throw new HttpError(409, 'ORDER_UNAVAILABLE', current.blocked ?? 'Order is unavailable.')
    }
    if (current.reviewed !== reviewed || (stripe && current.basis !== stripe.basis)) throw new HttpError(409, 'REVIEW_CHANGED', 'Prices or delivery details changed. Review and confirm the new total.')
    const id = randomUUID()
    const guestToken = guestAccess(owner, id)
    const duration = stripe ? Math.max(35, environment.SHOP_RESERVATION_MINUTES) : environment.SHOP_RESERVATION_MINUTES
    const expiresAt = new Date(Math.floor((Date.now() + duration * 60_000) / 1000) * 1000)
    const order = await tx.order.create({
      data: {
        id, number: 'VD-' + randomBytes(8).toString('hex').toUpperCase(),
        userId: 'userId' in owner ? owner.userId : undefined, guestDigest: guestToken ? digest(guestToken) : undefined,
        checkoutCartId: cart.id, activeCartId: cart.id, requestDigest, idempotencyKey,
        fullName: checkout.fullName, email: checkout.email, phone: checkout.phone, method: checkout.method, instructions: checkout.instructions, pickupInstructions: current.pickup?.instructions ?? '',
        subtotalCents: current.subtotalCents, shippingCents: current.shippingCents, taxCents: current.taxCents, totalCents: current.totalCents, expiresAt,
        address: checkout.address ? { create: checkout.address } : current.pickup?.address ? { create: current.pickup.address } : undefined,
        items: { create: current.items.map(({ productId, sku, name, quantity, unitPriceCents, lineTotalCents, cartLineVersion }) => (
          { productId, sku, name, quantity, unitPriceCents, lineTotalCents, cartLineVersion }
        )) },
        payment: stripe ? { create: { stripeTaxId: stripe.tax.id, live: stripe.live, frontendOrigin: stripe.origin,
          amountCents: current.totalCents, expiresAt, events: { create: financialDispatchReady('checkout') } } } : undefined,
        reservations: { create: current.items.map(({ productId, quantity }) => ({ productId, quantity, expiresAt, stripeHold: !!stripe })) },
        history: { create: { status: 'PENDING_PAYMENT', payment: 'UNPAID', reason: 'Order submitted and stock reserved' } },
      },
      select: { id: true, number: true, status: true, expiresAt: true },
    })
    return { ...order, guestToken }
  })
}

export async function expireReservations(limit = 250) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM shop_orders
      WHERE status = 'PENDING_PAYMENT' AND expires_at <= NOW()
        AND NOT EXISTS (SELECT 1 FROM shop_payments p WHERE p.order_id = shop_orders.id)
      ORDER BY expires_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`
    for (const { id } of rows) {
      const order = await lockOrder(tx, id)
      await releaseReservations(tx, id)
      await transitionOrder(tx, order, 'EXPIRED', 'Reservation expired')
    }
    return rows.length
  }, { timeout: 20_000 })
}

// Call only after a trusted payment confirmation. This function is not a public API.
export async function confirmPaidOrder(id: string, adminId?: string, stripe?: {
  sessionId: string; intentId: string; live: boolean; paidAt: Date
}) {
  return prisma.$transaction(async (tx) => {
    const snapshot = await tx.order.findUnique({ where: { id }, select: { checkoutCartId: true } })
    if (!snapshot) throw missingOrder()
    await tx.$queryRaw`SELECT id FROM carts WHERE id = ${snapshot.checkoutCartId}::uuid FOR UPDATE`
    const order = await lockOrder(tx, id)
    const payment = await tx.payment.findUnique({ where: { orderId: id } })
    if (stripe && (!payment || payment.live !== stripe.live
      || (payment.stripeSessionId && payment.stripeSessionId !== stripe.sessionId)
      || (payment.stripeIntentId && payment.stripeIntentId !== stripe.intentId))) {
      throw new HttpError(409, 'PAYMENT_MISMATCH', 'Stripe payment does not match the order.')
    }
    if (!stripe && payment) throw new HttpError(409, 'PAYMENT_STATE', 'A Stripe order requires verified Stripe payment.')
    if (order.paymentStatus === 'PAID' || order.paymentStatus === 'REFUNDED') return
    if (order.status !== 'PENDING_PAYMENT') throw new HttpError(409, 'PAYMENT_STATE', 'This order cannot be paid.')
    const reservations = await tx.inventoryReservation.findMany({ where: { orderId: id }, orderBy: { productId: 'asc' } })
    const productIds = reservations.map(({ productId }) => productId)
    await lockProducts(tx, productIds)
    const now = new Date()
    if (!reservations.length || (!stripe && order.expiresAt <= now) || reservations.some(({ releasedAt, stripeHold, expiresAt }) => releasedAt || (!stripeHold && expiresAt <= now))) {
      throw new HttpError(409, 'RESERVATION_EXPIRED', 'The stock reservation has expired.')
    }
    const products = await tx.product.findMany({ where: { id: { in: productIds } } })
    await releaseReservations(tx, id, now)
    for (const { productId, quantity } of reservations) {
      const product = products.find(({ id }) => id === productId)
      if (!product) throw new Error('Reserved product missing.')
      await setStock(tx, product, product.stock - quantity, 'Paid order ' + order.number, adminId ?? null)
    }
    const items = await tx.orderItem.findMany({ where: { orderId: id }, select: { productId: true, cartLineVersion: true } })
    for (const item of items) {
      await tx.cartItem.deleteMany({ where: { cartId: order.checkoutCartId, productId: item.productId, revision: item.cartLineVersion } })
    }
    await tx.order.update({ where: { id }, data: { activeCartId: null } })
    if (stripe && payment) await tx.payment.update({ where: { id: payment.id }, data: {
      state: 'PAID', stripeSessionId: stripe.sessionId, stripeIntentId: stripe.intentId, paidAt: stripe.paidAt,
      needsReview: false, sessionUrl: null, events: { create: financialDispatchReady('tax-sale') },
    } })
    await transitionOrder(tx, order, 'CONFIRMED', adminId ? 'Development payment simulation' : 'Payment confirmed', adminId, { paid: true })
  })
}

export async function changeOrderStatus(id: string, input: OrderTransition, adminId: string) {
  await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, id)
    if (input.status === 'CANCELLED') {
      if (order.status !== 'PENDING_PAYMENT' || order.paymentStatus === 'PAID' || order.expiresAt <= new Date()) {
        throw new HttpError(409, 'ORDER_TRANSITION', 'Only eligible unpaid orders can be cancelled.')
      }
      if (await tx.payment.findUnique({ where: { orderId: id }, select: { id: true } })) {
        throw new HttpError(409, 'STRIPE_SESSION_ACTIVE', 'Close the Stripe session before releasing stock.')
      }
      await releaseReservations(tx, id)
    } else {
      const next = order.status === 'CONFIRMED' ? 'PROCESSING' : order.status === 'PROCESSING'
        ? (order.method === 'SHIPPING' ? 'SHIPPED' : 'READY_FOR_PICKUP')
        : (order.status === 'SHIPPED' || order.status === 'READY_FOR_PICKUP') ? 'COMPLETED' : null
      if (order.paymentStatus !== 'PAID' || next !== input.status) throw new HttpError(409, 'ORDER_TRANSITION', 'This fulfillment transition is unavailable.')
    }
    await transitionOrder(tx, order, input.status, input.reason, adminId,
      input.status === 'SHIPPED' ? { tracking: input.tracking, carrier: input.carrier } : {})
  })
}

export async function adminOrder(id: string) {
  const order = await prisma.order.findUnique({ where: { id }, select: adminDetails })
  if (!order) throw missingOrder()
  return order
}

const fulfillmentStatuses: OrderStatus[] = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'READY_FOR_PICKUP']

export const ordersToFulfill = { paymentStatus: 'PAID', status: { in: fulfillmentStatuses } } satisfies Prisma.OrderWhereInput

export async function listAdminOrders(input: OrderFilters) {
  const { page, limit, search, status, payment, method, from, to } = input
  const contains = search ? { contains: search, mode: 'insensitive' as const } : undefined
  const where = {
    status: status === 'FULFILLMENT' ? undefined : status, paymentStatus: payment, method,
    AND: status === 'FULFILLMENT' ? ordersToFulfill : undefined,
    OR: contains ? [{ number: contains }, { fullName: contains }, { email: contains }] : undefined,
    createdAt: { gte: from ? new Date(from) : undefined, lt: to ? new Date(Date.parse(to) + 86_400_000) : undefined },
  }
  const [items, total, all, awaitingPayment, fulfillment, completed] = await prisma.$transaction([
    prisma.order.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { ...summaryFields, items: false, fullName: true, email: true } }),
    prisma.order.count({ where }), prisma.order.count(), prisma.order.count({ where: { status: 'PENDING_PAYMENT' } }),
    prisma.order.count({ where: ordersToFulfill }),
    prisma.order.count({ where: { status: 'COMPLETED' } }),
  ], { isolationLevel: 'RepeatableRead' })
  return { items, total, stats: { all, awaitingPayment, fulfillment, completed } }
}

const customerFields = {
  ...summaryFields,
  items: { ...summaryFields.items, select: {
    ...summaryFields.items.select,
    product: { select: { images: {
      where: { product: { status: 'ACTIVE' } },
      orderBy: [{ position: 'asc' }, { id: 'asc' }], take: 1, select: { id: true, updatedAt: true },
    } } },
  } },
} satisfies Prisma.OrderSelect

export async function listCustomerOrders(userId: string, page: number, limit: number, group?: 'active' | 'past') {
  const past: Prisma.OrderWhereInput = {
    OR: [{ status: { in: ['COMPLETED', 'CANCELLED', 'EXPIRED'] } }, { paymentStatus: 'REFUNDED' }],
  }
  const where = { userId, ...(group === 'past' ? past : group === 'active' ? { NOT: past } : {}) }
  const [items, total] = await prisma.$transaction([
    prisma.order.findMany({ where, select: customerFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
    prisma.order.count({ where }),
  ])
  return { items, total }
}

export async function customerOrder(id: string, userId: string) {
  const result = await prisma.order.findFirst({ where: { id, userId }, select: {
    ...customerFields, subtotalCents: true, shippingCents: true, taxCents: true, pickupInstructions: true,
    address: { select: { street: true, apartment: true, city: true, state: true, zip: true } },
  } })
  if (!result) throw missingOrder()
  return customerDelivery(result)
}
export async function guestOrder(id: string, token: string) {
  const result = await prisma.order.findFirst({ where: guestOrderAccessFilter(id, token), select: summaryFields })
  if (!result) throw missingOrder()
  return result
}

export async function findExistingCheckout(owner: CartOwner, input: OrderSubmission) {
  const cart = await prisma.cart.findUnique({ where: whereCartOwner(owner), select: { id: true } })
  if (!cart) return null
  const order = await prisma.order.findUnique({
    where: { checkoutCartId_idempotencyKey: { checkoutCartId: cart.id, idempotencyKey: input.idempotencyKey } },
    select: { id: true, requestDigest: true, payment: { select: { id: true } } },
  })
  if (!order) return null
  if (order.requestDigest !== digest(JSON.stringify({ checkout: input.checkout, reviewed: input.reviewed })) || !order.payment) {
    throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Start a new review before submitting changes.')
  }
  return order.id
}

export async function authorizePaymentOrder(id: string, owner: CartOwner, token?: string) {
  if ('userId' in owner) {
    const order = await prisma.order.findFirst({ where: { id, userId: owner.userId }, select: { id: true } })
    if (order) return
  }
  const guestToken = token ?? guestAccess(owner, id)
  if (guestToken && await prisma.order.findFirst({ where: guestOrderAccessFilter(id, guestToken), select: { id: true } })) return
  throw missingOrder()
}
