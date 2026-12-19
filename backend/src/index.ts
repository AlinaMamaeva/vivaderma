import './process-errors.js'
import { cleanupRateLimits, closeRateLimits } from './middleware/rate-limit.js'
import { diagnostic } from './logging.js'
import { processAccountIntake } from './services/account-intake.js'
import { processAccountEmails } from './services/account-email.js'
import { processSmsQueue } from './services/sms-queue.js'
import { app } from './app.js'
import { prisma } from './config/database.js'
import { environment } from './config/environment.js'

import { createCallbackWorker } from './services/callback-notifications.js'

import { dispatchNotifications } from './services/in-app-notifications.js'
import { maintainPayments } from './services/payment-maintenance.js'

let rateCleanup: Promise<void> | undefined
const rateTimer = setInterval(() => {
  if (rateCleanup) return
  rateCleanup = cleanupRateLimits().catch(() => diagnostic('worker', 'RATE_LIMIT_UNAVAILABLE', 'error')).finally(() => { rateCleanup = undefined })
}, 10_000)
rateTimer.unref()

let expirationRun: Promise<void> | undefined
function tickExpiration() {
  if (expirationRun) return
  expirationRun = maintainPayments().then(({ failures }) => {
    if (failures) diagnostic('worker', 'PAYMENT_RETRY', 'error')
  }).catch(() => {
    diagnostic('worker', 'RESERVATION_CLEANUP_FAILED', 'error')
  }).finally(() => { expirationRun = undefined })
}
const reservationTimer = setInterval(tickExpiration, 60_000)
reservationTimer.unref()

let notificationRun: Promise<void> | undefined
function tickNotifications() {
  if (notificationRun) return
  notificationRun = dispatchNotifications().then(() => undefined).catch(() => {
    diagnostic('worker', 'NOTIFICATION_DISPATCH_FAILED', 'error')
  }).finally(() => { notificationRun = undefined })
}
const notificationTimer = setInterval(tickNotifications, 10_000)
notificationTimer.unref()

let smsRun: Promise<void> | undefined
function tickSms() {
  if (environment.SMS_WORKER_ENABLED !== 'true' || smsRun) return
  smsRun = processSmsQueue().catch(() => { diagnostic('worker', 'SMS_QUEUE_FAILED', 'error') })
    .finally(() => { smsRun = undefined })
}
const smsTimer = setInterval(tickSms, 10_000)
smsTimer.unref()

let accountEmailRun: Promise<void> | undefined
function tickAccountEmail() {
  if (accountEmailRun) return
  accountEmailRun = processAccountIntake().then(() => processAccountEmails()).catch(() => {
    diagnostic('worker', 'ACCOUNT_EMAIL_QUEUE_FAILED', 'error')
  }).finally(() => { accountEmailRun = undefined })
}
const accountEmailTimer = setInterval(tickAccountEmail, 10_000)
accountEmailTimer.unref()

const worker = createCallbackWorker()
const server = app.listen(environment.BACKEND_PORT, environment.BACKEND_HOST, () => {
  diagnostic('process', 'SERVER_STARTED', 'info')
  worker.start()
  tickExpiration()
  tickNotifications()
  tickSms()
  tickAccountEmail()
})

function shutdown() {
  clearInterval(rateTimer)
  clearInterval(reservationTimer)
  clearInterval(notificationTimer)
  clearInterval(smsTimer)
  clearInterval(accountEmailTimer)
  server.close(() => {
    Promise.all([worker.stop(), rateCleanup, expirationRun, notificationRun, smsRun, accountEmailRun]).then(() => Promise.all([closeRateLimits(), prisma.$disconnect()])).catch(() => {
      diagnostic('process', 'SHUTDOWN_FAILED', 'error')
      process.exitCode = 1
    })
  })
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
