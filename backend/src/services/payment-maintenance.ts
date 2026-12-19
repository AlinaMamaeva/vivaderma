import { withPaymentMaintenanceLock } from '../operations/payment-lock.js'
import { prisma } from '../config/database.js'
import { stripeConfiguration } from '../config/stripe.js'
import { expireReservations } from './orders.js'
import { loadPayment, postStripeTaxSale, resumeStripeSession } from './stripe-payments.js'
import { postStripeTaxReversal, sendStripeRefund } from './stripe-refunds.js'

async function reconcilePayments(limit: number, assertHeld: () => Promise<void>) {
  const expired = await expireReservations()
  const config = stripeConfiguration()
  if (!config.configured) return { expired, checked: 0, failures: 0 }
  await assertHeld()
  const [orders, refunds] = await Promise.all([
    prisma.payment.findMany({
      where: { live: config.live, OR: [{ state: 'OPEN' }, { state: 'CREATING' }, { state: 'PAID', stripeTaxSaleId: null }] },
      select: { orderId: true, id: true }, take: limit, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    }),
    prisma.refund.findMany({
      where: { payment: { live: config.live }, OR: [{ state: { in: ['REQUESTED', 'PENDING'] } }, { state: 'SUCCEEDED', stripeReversalId: null }] },
      select: { id: true, state: true }, take: limit, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    }),
  ])
  let failures = 0
  for (const { orderId, id } of orders) {
    await assertHeld()
    try {
      const payment = await loadPayment(orderId)
      await assertHeld()
      if (payment?.state === 'PAID') await postStripeTaxSale(payment, assertHeld)
      else if (payment) {
        // Poll durable sessions. Do not initiate new Hosted Checkout sessions in the background.
        await resumeStripeSession(payment, false, assertHeld)
      }
    } catch { failures++ }
    finally {
      await prisma.payment.updateMany({ where: { id }, data: { updatedAt: new Date() } })
    }
  }
  for (const { id, state } of refunds) {
    await assertHeld()
    try {
      if (state === 'SUCCEEDED') await postStripeTaxReversal(id, assertHeld)
      else await sendStripeRefund(id, assertHeld)
    } catch { failures++ }
    finally {
      await prisma.refund.updateMany({ where: { id }, data: { updatedAt: new Date() } })
    }
  }
  return { expired, checked: orders.length + refunds.length, failures }
}

export async function maintainPayments(limit = 25) {
  return await withPaymentMaintenanceLock(assertHeld => reconcilePayments(limit, assertHeld)) ?? { expired: 0, checked: 0, failures: 0, skipped: true }
}

export async function cleanupExpiredGuestCarts() {
  const retentionCutoff = new Date(Date.now() - 7 * 24 * 60 * 60_000)
  return prisma.$executeRaw`DELETE FROM carts c
    WHERE c.user_id IS NULL AND c.expires_at < ${retentionCutoff}
    AND NOT EXISTS (SELECT 1 FROM shop_orders o WHERE o.checkout_cart_id = c.id AND o.active_cart_id IS NOT NULL)`
}
