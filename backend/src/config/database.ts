import { diagnostic } from '../logging.js'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.js'
import { environment } from './environment.js'

const adapter = new PrismaPg({
  connectionString: environment.DATABASE_URL,
  connectionTimeoutMillis: 3_000,
  query_timeout: 3_000,
}, {
  onPoolError: () => diagnostic('database', 'POOL_ERROR', 'error'),
  onConnectionError: () => diagnostic('database', 'CONNECTION_ERROR', 'error'),
})

export const prisma = new PrismaClient({ adapter, log: [], errorFormat: 'minimal' })
