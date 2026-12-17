import { processAccountEmails } from './services/account-email.js'
import { processSmsQueue } from './services/sms-queue.js'
import { app } from './app.js'
import { prisma } from './config/database.js'
import { environment } from './config/environment.js'

import { createCallbackWorker } from './services/callback-notifications.js'

import { dispatchNotifications } from './services/in-app-notifications.js'
import { maintainPayments } from './services/payment-maintenance.js'

let expirationRun: Promise<void> | undefined
function tickExpiration() {
  if (expirationRun) return
  expirationRun = maintainPayments().then(({ failures }) => {
    if (failures) console.error('Some Stripe records require another reconciliation attempt.')
  }).catch(() => {
    console.error('Order reservation cleanup failed.')
  }).finally(() => { expirationRun = undefined })
}
const reservationTimer = setInterval(tickExpiration, 60_000)
reservationTimer.unref()

let notificationRun: Promise<void> | undefined
function tickNotifications() {
  if (notificationRun) return
  notificationRun = dispatchNotifications().then(() => undefined).catch(() => {
    console.error('In-app notification dispatch needs retry.')
  }).finally(() => { notificationRun = undefined })
}
const notificationTimer = setInterval(tickNotifications, 10_000)
notificationTimer.unref()

let smsRun: Promise<void> | undefined
function tickSms() {
  if (environment.SMS_WORKER_ENABLED !== 'true' || smsRun) return
  smsRun = processSmsQueue().catch(() => { console.error('SMS queue needs attention.') })
    .finally(() => { smsRun = undefined })
}
const smsTimer = setInterval(tickSms, 10_000)
smsTimer.unref()

let accountEmailRun: Promise<void> | undefined
function tickAccountEmail() {
  if (accountEmailRun) return
  accountEmailRun = processAccountEmails().catch(() => {
    console.error('Account email queue needs attention.')
  }).finally(() => { accountEmailRun = undefined })
}
const accountEmailTimer = setInterval(tickAccountEmail, 10_000)
accountEmailTimer.unref()

const worker = createCallbackWorker()
const server = app.listen(environment.BACKEND_PORT, environment.BACKEND_HOST, () => {
  console.log(`Viva Derma backend listening at http://${environment.BACKEND_HOST}:${environment.BACKEND_PORT}`)
  worker.start()
  tickExpiration()
  tickNotifications()
  tickSms()
  tickAccountEmail()
})

function shutdown() {
  clearInterval(reservationTimer)
  clearInterval(notificationTimer)
  clearInterval(smsTimer)
  clearInterval(accountEmailTimer)
  server.close(() => {
    Promise.all([worker.stop(), expirationRun, notificationRun, smsRun, accountEmailRun]).then(() => prisma.$disconnect()).catch(() => {
      process.exitCode = 1
    })
  })
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
