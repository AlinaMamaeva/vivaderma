import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'

// Separate counters in the existing daily usage ledger. Count even ambiguous failures.
export async function chargeAttempt(scope: 'voice' | 'resend' | 'twilio', limit: number) {
  const day = new Date(new Date().toISOString().slice(0, 10))
  const rows = await prisma.$executeRaw`
    INSERT INTO writing_usage (day, scope, requests)
    SELECT ${day}::date, ${scope}, 1 WHERE ${limit} > 0
    ON CONFLICT (day, scope) DO UPDATE SET requests = writing_usage.requests + 1
    WHERE writing_usage.requests < ${limit}`
  if (!rows) throw new HttpError(429, 'PROVIDER_LIMIT', 'The daily service limit has been reached.')
}
