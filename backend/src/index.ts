import './process-errors.js'
import { performance } from 'node:perf_hooks'
import { cleanupRateLimits, closeRateLimits } from './middleware/rate-limit.js'
import { diagnostic } from './logging.js'
import { processAccountIntake } from './services/account-intake.js'
import { processAccountEmails } from './services/account-email.js'
import { processSmsQueue } from './services/sms-queue.js'
import { app } from './app.js'
import { prisma } from './config/database.js'
import { messagingPreview, bookingPreview, environment } from './config/environment.js'
import { createCallbackWorker } from './services/callback-notifications.js'
import { dispatchNotifications } from './services/in-app-notifications.js'
import { maintainPayments } from './services/payment-maintenance.js'
import { createPeriodicWorker } from './operations/workers.js'
import { setDraining } from './operations/metrics.js'
import { closeMonitoringPool } from './operations/queues.js'
import { closePaymentPool } from './operations/payment-lock.js'
import { waitForPhotoOperations } from './routes/photos.js'

const publicOnly = bookingPreview || environment.PUBLIC_RELEASE_ONLY === 'true' || environment.STAFF_PORTAL_ONLY === 'true'
const callback = createCallbackWorker(process.env, fetch, !publicOnly)
const workers = [
  createPeriodicWorker('payments', 60_000, async () => {
    const result = await maintainPayments()
    if (result.failures) diagnostic('worker', 'PAYMENT_RETRY', 'error')
    return result
  }, 'RESERVATION_CLEANUP_FAILED', !publicOnly),
  createPeriodicWorker('notifications', 10_000, async () => { await dispatchNotifications() }, 'NOTIFICATION_DISPATCH_FAILED', !publicOnly || messagingPreview),
  createPeriodicWorker('sms', 10_000, () => processSmsQueue(), 'SMS_QUEUE_FAILED', (!publicOnly || messagingPreview) && environment.SMS_WORKER_ENABLED === 'true'),
]
const intake = createPeriodicWorker('accountIntake', 10_000, () => processAccountIntake(), 'ACCOUNT_EMAIL_QUEUE_FAILED', !publicOnly || bookingPreview)
const delivery = createPeriodicWorker('accountEmail', 10_000, () => processAccountEmails(), 'ACCOUNT_EMAIL_QUEUE_FAILED', !publicOnly || bookingPreview)
let accountTimer: ReturnType<typeof setInterval> | undefined
let accountCycle: Promise<void> | undefined
function tickAccountEmail(scheduledAt: number) {
  if (!accountCycle) accountCycle = intake.run(scheduledAt).then(() => delivery.run(scheduledAt)).finally(() => { accountCycle = undefined })
}
const limiter = createPeriodicWorker('rateCleanup', 10_000, cleanupRateLimits, 'RATE_LIMIT_UNAVAILABLE')

let shuttingDown = false
const server = app.listen(environment.BACKEND_PORT, environment.BACKEND_HOST, () => {
  if (shuttingDown) return
  diagnostic('process', 'SERVER_STARTED', 'info')
  limiter.start(false)
  if (!publicOnly) callback.start()
  if (!publicOnly || messagingPreview) {
    for (const worker of workers) worker.start()
  }
  if (!publicOnly || bookingPreview) {
    tickAccountEmail(performance.now())
    let accountDue = performance.now() + 10_000
    accountTimer = setInterval(() => {
      const scheduledAt = accountDue
      accountDue = performance.now() + 10_000
      tickAccountEmail(scheduledAt)
    }, 10_000)
    accountTimer.unref()
  }
})
function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  setDraining()
  // Stop accepting timer work immediately, even while active HTTP requests
  // are draining. Keep DB pools available until all in-flight work settles.
  clearInterval(accountTimer)
  const pending = [callback.stop(), limiter.stop(), intake.stop(), delivery.stop(), accountCycle, ...workers.map(worker => worker.stop())]
  const deadline = setTimeout(() => {
    diagnostic('process', 'SHUTDOWN_TIMEOUT', 'error')
    server.closeAllConnections()
    // Unfinished durable jobs recover by their existing lease/idempotency
    // rules on the next instance. Do not discard or retry them here.
    process.exit(1)
  }, 30_000)
  const closed = new Promise<void>(resolve => { server.close(() => resolve()) })
  server.closeIdleConnections()
  void Promise.allSettled([closed, ...pending, waitForPhotoOperations()]).then(async results => {
    const pools = await Promise.allSettled([closeRateLimits(), closeMonitoringPool(), closePaymentPool(), prisma.$disconnect()])
    if ([...results, ...pools].some(result => result.status === 'rejected')) {
      diagnostic('process', 'SHUTDOWN_FAILED', 'error')
      process.exitCode = 1
    }
  })
    .finally(() => { clearTimeout(deadline) })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
