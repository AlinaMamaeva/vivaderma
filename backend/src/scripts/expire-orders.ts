import { diagnostic } from '../logging.js'
import { prisma } from '../config/database.js'
import { expireReservations } from '../services/orders.js'

try {
  let total = 0
  let batch: number
  do {
    batch = await expireReservations()
    total += batch
  } while (batch === 250)
  console.log(`Expired ${total} orders.`)
} catch {
  diagnostic('process', 'EXPIRATION_FAILED', 'error')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
