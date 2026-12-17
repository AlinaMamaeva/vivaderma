import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'

export async function checkHealth() {
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.')
  }

  return { status: 'ok', database: 'connected' } as const
}
