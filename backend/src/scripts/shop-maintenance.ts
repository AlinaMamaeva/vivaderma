import { closePaymentPool } from '../operations/payment-lock.js'
import { diagnostic } from '../logging.js'
import { prisma } from '../config/database.js'
import { cleanupExpiredGuestCarts, maintainPayments } from '../services/payment-maintenance.js'

try {
  if (process.argv.includes('--cleanup-guest-carts')) {
    console.log('Expired guest carts removed:', await cleanupExpiredGuestCarts())
  } else {
    const result = await maintainPayments()
    console.log('Shop maintenance:', { expired: result.expired, checked: result.checked, failures: result.failures, skipped: 'skipped' in result && result.skipped })
    if (result.failures) process.exitCode = 1
  }
} catch {
  diagnostic('process', 'MAINTENANCE_FAILED', 'error')
  process.exitCode = 1
} finally {
  await Promise.all([prisma.$disconnect(), closePaymentPool()])
}
