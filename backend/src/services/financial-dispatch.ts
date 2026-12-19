import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'

export function financialDispatchReady(operation: string) {
  return { sourceKey: 'dispatch-ready:' + operation, type: 'FINANCIAL_DISPATCH_READY' }
}

export async function claimFinancialDispatch(db: Prisma.TransactionClient, paymentId: string, operation: string) {
  const ready = await db.paymentEvent.findUnique({ where: { paymentId_sourceKey: {
    paymentId, sourceKey: financialDispatchReady(operation).sourceKey,
  } } })
  // An old obligation without a readiness event may already have reached Stripe.
  if (!ready) return false
  const { count } = await db.paymentEvent.createMany({ data: {
    paymentId, sourceKey: 'dispatch-started:' + operation, type: 'FINANCIAL_DISPATCH_STARTED',
  }, skipDuplicates: true })
  return count === 1
}

export async function financialDispatchState(db: Prisma.TransactionClient, paymentId: string, operation: string) {
  const readyKey = financialDispatchReady(operation).sourceKey
  const startedKey = 'dispatch-started:' + operation
  const events = await db.paymentEvent.findMany({ where: { paymentId, sourceKey: { in: [readyKey, startedKey] } } })
  if (!events.some(event => event.sourceKey === readyKey)) return 'unknown'
  const started = events.find(event => event.sourceKey === startedKey)
  if (!started) return 'unsent'
  // Avoid flagging an operation another request is still processing. This is
  // a monitoring grace period only and never authorizes another dispatch.
  return Date.now() - started.createdAt.getTime() < 60_000 ? 'in-flight' : 'unknown'
}

export async function flagFinancialReview(paymentId: string, operation: string) {
  await prisma.$transaction(async tx => {
    await tx.payment.update({ where: { id: paymentId }, data: { needsReview: true } })
    await tx.paymentEvent.createMany({ data: {
      paymentId, sourceKey: 'dispatch-review:' + operation, type: 'RECONCILIATION_REQUIRED',
    }, skipDuplicates: true })
  })
}
