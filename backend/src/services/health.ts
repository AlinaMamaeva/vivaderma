import { prisma } from '../config/database.js'
import { environment } from '../config/environment.js'
import { HttpError } from '../middleware/errors.js'
import { patientPhotoStorage } from '../storage/patient-photos.js'
import { isDraining } from '../operations/metrics.js'
import { probeRateLimits } from '../middleware/rate-limit.js'
import { cachedProbe } from '../operations/probe.js'
import { accountEmailMode } from './account-email.js'

const database = cachedProbe(async () => {
  const [result] = await prisma.$queryRaw<{ intake: boolean }[]>`SELECT to_regclass('account_email_intake') IS NOT NULL AS intake`
  return result
}, 1000, 900)
const limiter = cachedProbe(probeRateLimits, 1000, 850)
const publicOnly = environment.PUBLIC_RELEASE_ONLY === 'true'
const storageRequired = environment.PATIENT_BOOKING_ONLY !== 'true' && environment.STAFF_PORTAL_ONLY !== 'true' && !publicOnly && (process.env.NODE_ENV === 'production' || !!environment.PATIENT_PHOTO_DIR || process.env.PRIVATE_PHOTO_WRITES === 'integrity-v1')
const storage = cachedProbe(async () => {
  await patientPhotoStorage.probe(process.env.PRIVATE_PHOTO_WRITES === 'integrity-v1')
  return true
}, 2000, 750)
function configured() {
  if (publicOnly) {
    // No patient/authentication routes are mounted in Release 1. Require the
    // public limiter and HTTPS origins in production, without private storage.
    if (process.env.NODE_ENV !== 'production') return !!(environment.RATE_LIMIT_SECRET ?? environment.AUTH_JWT_SECRET)
    return !!environment.RATE_LIMIT_SECRET && environment.CORS_ORIGINS.length > 0 &&
      environment.CORS_ORIGINS.every(origin => origin.startsWith('https://'))
  }
  if (!environment.AUTH_JWT_SECRET) return false
  if (process.env.NODE_ENV !== 'production') return true
  const secrets = [environment.AUTH_JWT_SECRET, environment.RATE_LIMIT_SECRET, process.env.ADMIN_MFA_KEY]
  if (environment.ACCOUNT_EMAIL_SECRET) secrets.push(environment.ACCOUNT_EMAIL_SECRET)
  const normalized = secrets.map(value => value?.toLowerCase())
  const independent = normalized.every(value => /^[a-f0-9]{64}$/.test(value ?? '')) && new Set(normalized).size === normalized.length
  return independent && (environment.STAFF_PORTAL_ONLY === 'true' || environment.PATIENT_BOOKING_ONLY === 'true' || !!environment.PATIENT_PHOTO_DIR) && environment.CORS_ORIGINS.length > 0 &&
    environment.CORS_ORIGINS.every(origin => origin.startsWith('https://')) &&
    (environment.ACCOUNT_EMAIL_PROVIDER === 'disabled' || accountEmailMode() !== 'disabled')
}
export async function readiness() {
  if (isDraining()) return { ready: false, database: 'unknown', storage: 'unknown', limiter: 'unknown', schema: 'unknown', configuration: 'unknown' } as const
  const [db, files, rate] = await Promise.all([database(), storageRequired ? storage() : Promise.resolve(true), limiter()])
  const config = configured()
  return { ready: !!db?.intake && !!files && !!rate && config && !isDraining(), limiter: rate ? 'available' : 'unavailable', schema: db ? db.intake ? 'available' : 'unavailable' : 'unknown', database: db ? 'available' : 'unavailable',
    storage: storageRequired ? files ? 'available' : 'unavailable' : 'not-configured', configuration: config ? 'valid' : 'invalid' } as const
}
// Preserve the legacy health contract for local callers. Use /ready for ingress
// and /live for process supervisors. Neither requires an operations token.
export async function checkHealth() {
  if (isDraining() || !await database()) throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.')
  return { status: 'ok', database: 'connected' } as const
}
