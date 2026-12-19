import { diagnostic } from '../logging.js'
import type { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.js'
import { environment } from './environment.js'

let corePool: Pool | undefined
class ObservedPrismaPg extends PrismaPg {
  override async connect() {
    const connection = await super.connect()
    // The adapter owns and disposes its pool, including a fresh pool after
    // Prisma reconnects. Measure that actual driver instead of an old pool.
    corePool = connection.underlyingDriver()
    return connection
  }
}
const adapter = new ObservedPrismaPg({
  connectionString: environment.DATABASE_URL,
  max: environment.DATABASE_POOL_MAX,
  connectionTimeoutMillis: 3_000,
  query_timeout: 3_000,
  // Prisma can dispatch independent relation reads together on one transaction client.
  // Use pg's supported pipelining instead of its deprecated busy-client queue.
  pipeline: true,
}, {
  onPoolError: () => diagnostic('database', 'POOL_ERROR', 'error'),
  onConnectionError: () => diagnostic('database', 'CONNECTION_ERROR', 'error'),
})
export const prisma = new PrismaClient({ adapter, log: [], errorFormat: 'minimal' })
export function corePoolMetrics() {
  return { max: environment.DATABASE_POOL_MAX, total: corePool?.totalCount ?? 0, idle: corePool?.idleCount ?? 0, waiting: corePool?.waitingCount ?? 0 }
}
