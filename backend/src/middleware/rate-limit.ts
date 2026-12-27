import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import type { Request, RequestHandler, Response } from 'express'
import { environment } from '../config/environment.js'
import { Pool } from 'pg'
import { diagnostic } from '../logging.js'
import { accountEmail, loginSchema, registrationRequestSchema } from '../schemas/auth.js'
import type { z } from 'zod'
import { HttpError } from './errors.js'

type Policy = readonly [burst: number, windowMs: number]
const minute = 60_000
export const policies = {
  credentialsIp: [60, 15 * minute],
  malformedCredentials: [12, 15 * minute],
  loginAccount: [12, 15 * minute],
  registrationIp: [60, 15 * minute],
  registrationProofIp: [120, 15 * minute],
  registrationMalformed: [12, 15 * minute],
  registrationAccount: [5, 15 * minute],
  registrationToken: [20, 15 * minute],
  mfaIp: [60, 15 * minute],
  mfaChallenge: [20, 15 * minute],
  mfaActor: [20, 15 * minute],
  recoveryIp: [40, 15 * minute],
  recoveryAccount: [8, 15 * minute],
  securityTokenIp: [40, 15 * minute],
  resetToken: [20, 15 * minute],
  securityActor: [8, 15 * minute],
  securityVerify: [20, 15 * minute],
  invitations: [8, 15 * minute],
  link: [20, 15 * minute],
  sessionIp: [600, minute],
  logoutIp: [60, minute],
  sessionActor: [180, minute],
  contact: [5, minute],
  callback: [8, minute],
  intakeAccount: [6, 15 * minute],
  availability: [120, minute],
  booking: [20, minute],
  bookingActor: [8, 15 * minute],
  catalog: [240, minute],
  publicImages: [480, minute],
  protectedIp: [900, minute],
  actorRead: [600, minute],
  actorWrite: [180, minute],
  photoUpload: [24, minute],
  photoDownload: [240, minute],
  photoPublish: [60, minute],
  messageWrite: [60, minute],
  messageVerify: [20, 10 * minute],
  voice: [12, minute],
  writing: [12, minute],
  smsChange: [20, minute],
  smsRequest: [5, 10 * minute],
  smsCheck: [20, 10 * minute],
  smsAdmin: [20, minute],
  cartIp: [300, minute],
  cartRead: [120, minute],
  cartWrite: [120, minute],
  checkoutIp: [120, minute],
  checkoutReview: [60, minute],
  checkoutOrder: [15, minute],
  guestLookup: [60, minute],
  paymentRead: [60, minute],
  paymentWrite: [20, minute],
  adminImageUpload: [24, minute],
  staffActivity: [120, minute],
} as const satisfies Record<string, Policy>

export type PolicyName = keyof typeof policies
const bucketCount = 65_536
// The limiter must not consume the application's authentication/clinical
// Prisma pool during a lock or database outage. Both queue and server work
// are bounded, and pg Pool.query retires errored connections.
const poolSize = 4
const maxPending = 12
let pending = 0
const limiterUrl = new URL(environment.DATABASE_URL)
limiterUrl.searchParams.set('application_name', 'vivaderma-rate-limiter')
limiterUrl.searchParams.set('statement_timeout', '1500')
limiterUrl.searchParams.set('lock_timeout', '750')
limiterUrl.searchParams.set('query_timeout', '2000')
const limiterPool = new Pool({
  connectionString: limiterUrl.toString(),
  max: poolSize,
  connectionTimeoutMillis: 1_000,
  statement_timeout: 1_500,
  lock_timeout: 750,
  query_timeout: 2_000,
  allowExitOnIdle: true,
})
limiterPool.on('error', () => diagnostic('database', 'POOL_ERROR', 'error'))

export function limiterPoolMetrics() {
  return { max: poolSize, total: limiterPool.totalCount, idle: limiterPool.idleCount, waiting: limiterPool.waitingCount, pending, maxPending }
}

export async function probeRateLimits() {
  if (pending >= poolSize) return false
  pending++
  try { await limiterPool.query('SELECT 1 FROM rate_limit_buckets LIMIT 0'); return true }
  finally { pending-- }
}

export async function closeRateLimits() {
  await limiterPool.end()
}

// Canonical IPv4 IDs and IPv6 /64 prefixes. URL canonicalization handles
// embedded IPv4 and compressed IPv6 without trusting any header here.
export function networkIdentity(value: string | undefined): string {
  if (!value || !isIP(value)) return 'unknown'
  if (isIP(value) === 4) return 'v4:' + value
  const host = new URL('http://[' + value.split('%')[0] + ']/').hostname.slice(1, -1)
  const [head, tail] = host.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const parts = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
  const numbers = parts.map(part => parseInt(part, 16))
  if (numbers.slice(0, 5).every(part => part === 0) && numbers[5] === 65535) {
    return 'v4:' + [numbers[6] >> 8, numbers[6] & 255, numbers[7] >> 8, numbers[7] & 255].join('.')
  }
  return 'v6:' + numbers.slice(0, 4).map(part => part.toString(16)).join(':')
}

// Only the public Render edge validates this hint. Private traffic can
// supply it too, so it may add a limit but never replace the hard ceiling.
export const ipIdentity = (req: Request) => {
  if (environment.PATIENT_BOOKING_ONLY === 'true' || environment.STAFF_PORTAL_ONLY === 'true') return 'staff:all-ingress'
  return networkIdentity(req.ip ?? req.socket.remoteAddress)
}

export async function limitNetwork(policy: PolicyName, req: Request, res: Response) {
  await enforceRateLimit(policy, ipIdentity(req), res)
  if (environment.PATIENT_BOOKING_ONLY !== 'true' && environment.STAFF_PORTAL_ONLY !== 'true') return
  const hint = networkIdentity(req.get('cf-connecting-ip'))
  const client = 'staff:edge:' + hint
  // Never debit the same finite slot twice.
  if (bucket(policy, client) !== bucket(policy, 'staff:all-ingress')) {
    await enforceRateLimit(policy, client, res)
  }
}
export function actorIdentity(req: Request, res: Response) {
  return res.locals.user?.id ? 'user:' + res.locals.user.id : ipIdentity(req)
}
export function cartIdentity(req: Request, res: Response) {
  return res.locals.owner?.userId ? 'user:' + res.locals.owner.userId : ipIdentity(req)
}
export function bookingIdentity(req: Request, res: Response) {
  return res.locals.bookingPatientUserId ? 'user:' + res.locals.bookingPatientUserId : ipIdentity(req)
}
// Charge target identifiers only for structurally valid requests. Invalid
// input still consumes the preceding network budget. This prevents malformed
// requests from exhausting another person's email or token allowance.
export function resetIdentity(schema: z.ZodType<{ token: string }>): Identity {
  return req => {
    const result = schema.safeParse(req.body)
    return result.success ? 'token:' + result.data.token : undefined
  }
}
export function emailIdentity(schema: z.ZodType<{ email: string }>): Identity {
  return req => {
    const result = schema.safeParse(req.body)
    if (!result.success) return undefined
    const email = accountEmail.safeParse(result.data.email)
    return email.success ? 'email:' + email.data : undefined
  }
}

function bucket(policy: PolicyName, identity: string) {
  const secret = environment.RATE_LIMIT_SECRET ?? environment.AUTH_JWT_SECRET
  if (!secret) throw new HttpError(503, 'RATE_LIMIT_UNAVAILABLE', 'Please try again shortly.')
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update('vivaderma-rate-v1\0' + policy + '\0' + identity)
    .digest().readUInt16BE()
}

/** GCRA, with time from PostgreSQL rather than the individual API clocks.
 * A denied request never advances the bucket. Each scope has a fixed number
 * of keyed slots, including for arbitrary public inputs. */
export async function consume(policy: PolicyName, identity: string): Promise<number> {
  const [burst, windowMs] = policies[policy]
  const interval = Math.ceil(windowMs / burst)
  const tolerance = (burst - 1) * interval
  const slot = bucket(policy, identity)
  if (slot >= bucketCount || pending >= maxPending)
    throw new HttpError(503, 'RATE_LIMIT_UNAVAILABLE', 'Please try again shortly.')
  pending++
  try {
    const result = await limiterPool.query<{ admitted: number }>(`
      INSERT INTO rate_limit_buckets (policy, slot, next_at)
      VALUES ($1, $2, (extract(epoch from clock_timestamp()) * 1000)::bigint + $3::bigint)
      ON CONFLICT (policy, slot) DO UPDATE SET next_at =
        greatest(rate_limit_buckets.next_at, (extract(epoch from clock_timestamp()) * 1000)::bigint) + $3::bigint
      WHERE rate_limit_buckets.next_at <= (extract(epoch from clock_timestamp()) * 1000)::bigint + $4::bigint
      RETURNING 1 AS admitted
    `, [policy, slot, interval, tolerance])
    return result.rowCount === 1 ? 0 : Math.ceil(interval / 1000)
  } catch {
    throw new HttpError(503, 'RATE_LIMIT_UNAVAILABLE', 'Please try again shortly.')
  } finally {
    pending--
  }
}

type Identity = (req: Request, res: Response) => string | undefined
export async function enforceRateLimit(policy: PolicyName, identity: string, res: Response) {
  let retry: number
  try { retry = await consume(policy, identity) }
  catch (error) {
    res.set('Retry-After', '2')
    throw error
  }
  if (retry) {
    res.set('Retry-After', String(retry))
    throw new HttpError(429, 'RATE_LIMIT', 'Too many requests. Please wait and try again.')
  }
}

export function rateLimit(policy: PolicyName, identify: Identity = actorIdentity): RequestHandler {
  return async (req, res, next) => {
    if (identify === ipIdentity) { await limitNetwork(policy, req, res); next(); return }
    const identity = identify(req, res)
    if (identity) await enforceRateLimit(policy, identity, res)
    next()
  }
}

// The network budget also bounds the number of distinct email inputs
// processed by the account budget. Invalid email input uses a separate
// per-network bucket instead of creating attacker-chosen identifiers.
export function credentialAccount(policy: 'loginAccount' | 'registrationAccount'): RequestHandler {
  return async (req, res, next) => {
    // Match the controllers' complete schemas. Staff login accepts its
    // enrollment grant separately from the credential fields.
    const { enrollment: _enrollment, ...loginInput } = req.body ?? {}
    const result = policy === 'loginAccount' ? loginSchema.safeParse(loginInput) : registrationRequestSchema.safeParse(req.body)
    if (result.success) await enforceRateLimit(policy, 'email:' + result.data.email, res)
    else await limitNetwork(policy === 'registrationAccount' ? 'registrationMalformed' : 'malformedCredentials', req, res)
    next()
  }
}

export const authenticatedLimit: RequestHandler = (req, res, next) =>
  rateLimit(req.method === 'GET' || req.method === 'HEAD' ? 'actorRead' : 'actorWrite')(req, res, next)

export async function cleanupRateLimits() {
  // Do not queue maintenance behind a saturated limiter. SKIP LOCKED permits
  // concurrent instances and avoids acquiring a lock on an active counter.
  if (pending >= poolSize) return { skipped: true }
  pending++
  try {
    await limiterPool.query(`DELETE FROM rate_limit_buckets WHERE ctid IN (
      SELECT ctid FROM rate_limit_buckets
      WHERE next_at <= (extract(epoch from clock_timestamp()) * 1000)::bigint
      ORDER BY next_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    )`)
  } finally { pending-- }
}

// Expensive operations have local admission bounds in addition to shared
// frequency budgets. A disconnected client does not release a slot before
// the handler actually settles. These gates never queue work.
function boundedWork(max: number) {
  let active = 0
  return (handler: RequestHandler): RequestHandler => async (req, res, next) => {
    if (active >= max) {
      res.set('Retry-After', '2')
      throw new HttpError(503, 'WORK_BUSY', 'The service is busy. Please try again shortly.')
    }
    active++
    try { await handler(req, res, next) }
    finally { active-- }
  }
}

const intakeGate = boundedWork(4)
export const intakeWork = (handler: RequestHandler) => intakeGate(async (req, res, next) => {
  try { await handler(req, res, next) }
  catch (error) {
    if (error instanceof HttpError && error.status === 503) res.set('Retry-After', '2')
    throw error
  }
})
export const credentialWork = boundedWork(8)
export const writingWork = boundedWork(4)
