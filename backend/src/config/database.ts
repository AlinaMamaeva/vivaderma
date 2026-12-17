import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.js'
import { environment } from './environment.js'

const adapter = new PrismaPg({
  connectionString: environment.DATABASE_URL,
  connectionTimeoutMillis: 3_000,
  query_timeout: 3_000,
})

export const prisma = new PrismaClient({ adapter })
