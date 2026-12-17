import { prisma } from '../config/database.js'
import { cleanupExpiredGuestCarts, maintainPayments } from '../services/payment-maintenance.js'

try {
  if (process.argv.includes('--cleanup-guest-carts')) {
    console.log('Expired guest carts removed:', await cleanupExpiredGuestCarts())
  } else {
    const result = await maintainPayments()
    console.log('Shop maintenance:', result)
    if (result.failures) process.exitCode = 1
  }
} catch {
  console.error('Shop maintenance could not finish.')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
