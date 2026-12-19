import { timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'
import { environment } from '../config/environment.js'
import { corePoolMetrics } from '../config/database.js'
import { limiterPoolMetrics } from '../middleware/rate-limit.js'
import { readiness } from '../services/health.js'
import { backupStatus } from '../operations/backup-status.js'
import { processMetrics } from '../operations/metrics.js'
import { monitoringPoolMetrics, queueSnapshot } from '../operations/queues.js'
import { paymentPoolMetrics } from '../operations/payment-lock.js'
import { workerMetrics } from '../operations/workers.js'
import { accountEmailMode } from '../services/account-email.js'
import { smsMode } from '../services/sms-provider.js'
import { callbackBinding } from '../services/notification-senders.js'
import { stripeConfiguration } from '../config/stripe.js'
import { boundedOperations, boundedPublicHealth } from '../operations/admission.js'

export const live: RequestHandler = (_req, res) => { res.json({ status: 'ok' }) }
export const ready: RequestHandler = boundedPublicHealth(async (_req, res) => {
  const result = await readiness()
  res.status(result.ready ? 200 : 503).json({ status: result.ready ? 'ready' : 'unavailable' })
})
export const internalHealth: RequestHandler = async (req, res, next) => {
  const secret = environment.OPERATIONS_TOKEN
  const bearer = req.get('Authorization')
  const reusedSecret = [environment.AUTH_JWT_SECRET, process.env.ADMIN_MFA_KEY, environment.RATE_LIMIT_SECRET, environment.ACCOUNT_EMAIL_SECRET]
    .some(value => value?.toLowerCase() === secret?.toLowerCase())
  if (!secret || reusedSecret ||
    !bearer || !/^Bearer [a-fA-F0-9]{64}$/.test(bearer) || !timingSafeEqual(Buffer.from(bearer.slice(7), 'hex'), Buffer.from(secret, 'hex'))) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } })
    return
  }
  await snapshot(req, res, next)
}
const snapshot = boundedOperations(async (_req, res) => {
  const [health, queues, backup] = await Promise.all([readiness(), queueSnapshot(), backupStatus()])
  const payments = stripeConfiguration()
  res.json({ health, delivery: { callbackEmail: !!callbackBinding('email', process.env), callbackSms: !!callbackBinding('sms', process.env),
    smsWorker: environment.PUBLIC_RELEASE_ONLY !== 'true' && environment.SMS_WORKER_ENABLED === 'true', smsDelivery: smsMode() !== 'disabled',
    accountEmail: accountEmailMode() !== 'disabled', paymentReconciliation: payments.configured, newPayments: payments.enabled }, process: processMetrics(), workers: workerMetrics(),
    pools: { application: corePoolMetrics(), limiter: limiterPoolMetrics(), monitoring: monitoringPoolMetrics(), payment: paymentPoolMetrics() },
    telemetry: queues ? { available: true, ...queues } : { available: false }, backup })
})
