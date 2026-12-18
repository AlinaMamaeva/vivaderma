import { createHmac, randomBytes, createHash } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'
import QRCode from 'qrcode'
import { prisma } from '../config/database.js'
import { mfaKey, openFactor, seal } from './staff-crypto.js'
import { HttpError } from '../middleware/errors.js'
import type { Prisma, StaffAccess } from '../generated/prisma/client.js'
import { publicUser, signSession } from './auth.js'

type Tx = Prisma.TransactionClient
const minute = 60_000
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const grantDigest = (id: string, value: string) => createHmac('sha256', mfaKey())
  .update('enroll:' + id + ':' + value).digest('hex')
const invalid = () => new HttpError(403, 'MFA_FAILED', 'Verification failed. Check your code or restart sign-in.')
const expires = (minutes: number) => new Date(Date.now() + minutes * minute)
const clear = { challengeHash: null, challengeUntil: null, pendingSecret: null, challengeVersion: null }
export function event(tx: Tx, actor: string | null, action: string, outcome: string, target = actor) {
  return tx.accessEvent.create({ data: { actor, action, outcome, resource: 'STAFF', target } })
}
async function lock(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`
  const user = await tx.user.findUniqueOrThrow({ where: { id }, select: { ...publicUser, sessionVersion: true, staff: true } })
  if (user.role !== 'ADMIN' || !user.staff?.active) throw invalid()
  return { ...user, staff: user.staff }
}
async function reject(tx: Tx, staff: StaffAccess, action: string) {
  const failures = staff.failures + 1
  await tx.staffAccess.update({ where: { userId: staff.userId }, data: failures >= 5
    ? { ...clear, failures: 0, lockedUntil: expires(15) } : { failures } })
  await event(tx, staff.userId, action, 'DENIED')
  return null
}
function unlocked(s: StaffAccess) {
  return !s.lockedUntil || +s.lockedUntil <= Date.now()
}
function codes() {
  return Array.from({ length: 8 }, () => randomBytes(16).toString('hex'))
}
function step(s: StaffAccess, encrypted: string, code: string) {
  if (!/^\d{6}$/.test(code)) return null
  const now = Date.now()
  const otp = new TOTP({ secret: openFactor(s.userId, encrypted) })
  const delta = otp.validate({ token: code, timestamp: now, window: 1 })
  if (delta === null || delta > 0) return null
  const counter = Math.floor(now / 30000) + delta
  return counter > s.lastStep ? counter : null
}

export async function begin(id: string, version: number, grant?: string) {
  mfaKey()
  const result = await prisma.$transaction(async tx => {
    const { staff, email, sessionVersion } = await lock(tx, id)
    if (version !== sessionVersion || !unlocked(staff)) {
      await event(tx, id, 'LOGIN', 'DENIED')
      return null
    }
    const enroll = !staff.secret
    if (enroll && !grant) return { mode: 'authorize' as const }
    if (enroll && (!staff.grantUntil || +staff.grantUntil <= Date.now() || grantDigest(id, grant!) !== staff.grantHash)) {
      return reject(tx, staff, 'ENROLL')
    }
    const challenge = randomBytes(32).toString('hex')
    const otp = enroll ? new TOTP({ issuer: 'Viva Derma', label: email, secret: new Secret({ size: 20 }) }) : null
    await tx.staffAccess.update({ where: { userId: id }, data: {
      challengeHash: digest(challenge), challengeUntil: expires(3), challengeVersion: version,
      pendingSecret: otp ? seal(id, otp.secret.base32) : null, grantHash: null, grantUntil: null,
    } })
    await event(tx, id, enroll ? 'ENROLL_BEGIN' : 'LOGIN_BEGIN', 'CHALLENGED')
    return { challenge, mode: otp ? 'enroll' as const : 'login' as const, otp }
  })
  if (!result) throw invalid()
  const { otp, ...response } = result
  return { ...response, ...(otp && { manual: otp.secret.base32, qr: await QRCode.toDataURL(otp.toString()) }) }
}

export async function discardChallenge(challenge?: string) {
  if (challenge) await prisma.staffAccess.updateMany({ where: { challengeHash: digest(challenge) }, data: clear })
}

export async function finish(challenge: string, code: string) {
  mfaKey()
  const hash = digest(challenge)
  const row = await prisma.staffAccess.findUnique({ where: { challengeHash: hash }, select: { userId: true } })
  if (!row) {
    await event(prisma, null, 'CHALLENGE', 'DENIED')
    throw invalid()
  }
  const id = row.userId
  const result = await prisma.$transaction(async tx => {
    const { staff: s, sessionVersion, ...user } = await lock(tx, id)
    if (!unlocked(s) || s.challengeHash !== hash || s.challengeVersion !== sessionVersion ||
        !s.challengeUntil || +s.challengeUntil <= Date.now()) {
      await event(tx, id, 'CHALLENGE', 'DENIED')
      return null
    }
    const secret = s.pendingSecret ?? s.secret
    if (!secret) throw invalid()
    const recovery = !s.pendingSecret && s.recovery.includes(digest(code))
    if (recovery) openFactor(id, secret)
    const accepted = recovery ? s.lastStep : step(s, secret, code)
    if (accepted === null) return reject(tx, s, 'MFA')
    const fresh = s.pendingSecret ? codes() : undefined
    await tx.staffAccess.update({ where: { userId: id }, data: {
      ...clear, secret, lastStep: accepted, failures: 0,
      recovery: fresh?.map(digest) ?? s.recovery.filter(hash => hash !== digest(code)),
    } })
    if (recovery) await tx.authSession.deleteMany({ where: { userId: id } })
    const expiresAt = expires(480)
    const session = await tx.authSession.create({ data: { userId: id, staffVersion: sessionVersion,
      expiresAt, activityAt: new Date(), mfaAt: new Date() } })
    await event(tx, id, fresh ? 'ENROLLED' : recovery ? 'RECOVERY_LOGIN' : 'MFA_LOGIN', 'SUCCESS')
    return { user: { ...user, staffRole: s.role }, fresh, session }
  })
  if (!result) throw invalid()
  const { user, fresh, session } = result
  return { user, recoveryCodes: fresh, token: await signSession(id, session.id, Math.floor(+session.expiresAt / 1000), true) }
}

export async function elevate(id: string, sessionId: string, code: string, scope: string) {
  const ok = await prisma.$transaction(async tx => {
    const { staff, sessionVersion } = await lock(tx, id)
    if (!staff.secret || !unlocked(staff)) throw invalid()
    const counter = step(staff, staff.secret, code)
    if (counter === null) return reject(tx, staff, 'STEP_UP')
    await tx.staffAccess.update({ where: { userId: id }, data: { lastStep: counter, failures: 0 } })
    await tx.authSession.update({ where: { id: sessionId, userId: id, staffVersion: sessionVersion,
      expiresAt: { gt: new Date(Date.now()) }, createdAt: { gt: expires(-480) }, activityAt: { gt: expires(-15) } },
      data: { verifiedFor: scope, verifiedUntil: expires(5) } })
    await event(tx, id, 'STEP_UP_' + scope, 'SUCCESS')
    return true
  })
  if (!ok) throw invalid()
}

// Lock in the same order as revocation. The checked grant cannot be deleted
// or replaced between this point and the durable sensitive mutation.
export async function requireStep(tx: Tx, actor: string, sessionId: string, scope: string) {
  const { staff, sessionVersion } = await lock(tx, actor)
  if (!sessionId || !staff.secret || (!['codes', 'password'].includes(scope) && staff.role !== 'OWNER')) throw invalid()
  await tx.$queryRaw`SELECT id FROM auth_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`
  const now = new Date(Date.now())
  if (!await tx.authSession.count({ where: {
    id: sessionId, userId: actor, staffVersion: sessionVersion, mfaAt: { not: null },
    activityAt: { gt: expires(-15) }, createdAt: { gt: expires(-480) }, expiresAt: { gt: now },
    verifiedFor: scope, verifiedUntil: { gt: now },
  } })) throw invalid()
}

export async function regenerate(id: string, sessionId: string) {
  return prisma.$transaction(async tx => {
    await requireStep(tx, id, sessionId, 'codes')
    const recoveryCodes = codes()
    await tx.authSession.update({ where: { id: sessionId, userId: id, verifiedFor: 'codes', verifiedUntil: { gt: new Date() } },
      data: { verifiedFor: null, verifiedUntil: null } })
    await tx.authSession.deleteMany({ where: { userId: id, id: { not: sessionId } } })
    await tx.staffAccess.update({ where: { userId: id }, data: { ...clear, recovery: recoveryCodes.map(digest) } })
    await event(tx, id, 'CODES_REPLACED', 'SUCCESS')
    return { recoveryCodes }
  })
}

// Operator only. Never called by a public route. The initial OWNER must be
// individually nominated. All subsequent assignments require an enrolled owner.
export async function grantEnrollment(id: string, recoveryCode?: string, persist?: (token: string) => void) {
  mfaKey()
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(713029)`
    await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`
    const user = await tx.user.findUniqueOrThrow({ where: { id, role: 'ADMIN' }, select: { staff: true } })
    if (!user.staff && await tx.staffAccess.count()) throw invalid()
    if (user.staff && !user.staff.active) throw invalid()
    if (user.staff?.secret) {
      openFactor(id, user.staff.secret)
      // An operator cannot replace an existing factor on their authority alone.
      if (!recoveryCode || !user.staff.recovery.includes(digest(recoveryCode))) throw invalid()
      await tx.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } } })
      await tx.authSession.deleteMany({ where: { userId: id } })
      await tx.staffAccess.update({ where: { userId: id }, data: { secret: null, recovery: [], lastStep: -1 } })
      await event(tx, null, 'OPERATOR_RECOVERY', 'SUCCESS', id)
    } else if (recoveryCode) throw invalid()
    const grant = randomBytes(32).toString('hex')
    const data = { ...clear, grantHash: grantDigest(id, grant), grantUntil: expires(10) }
    await tx.staffAccess.upsert({ where: { userId: id }, update: data, create: { ...data, role: 'OWNER', userId: id } })
    await event(tx, null, 'OPERATOR_GRANT', 'SUCCESS', id)
    // A failed exclusive write must roll back both recovery and role assignment.
    persist?.(grant)
    return grant
  })
}

export async function manage(actor: string, sessionId: string, id: string, change:
  { kind: 'reset' } | { kind: 'staff'; role: StaffAccess['role']; active: boolean }) {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(713029)`
    await requireStep(tx, actor, sessionId, change.kind)
    if (actor === id) throw invalid()
    await tx.authSession.update({ where: { id: sessionId, userId: actor, verifiedFor: change.kind, verifiedUntil: { gt: new Date() } },
      data: { verifiedFor: null, verifiedUntil: null } })
    const user = await tx.user.update({ where: { id, role: 'ADMIN' }, data: { sessionVersion: { increment: 1 } }, select: { staff: true } })
    await tx.authSession.deleteMany({ where: { userId: id } })
    const reset = { ...clear, grantHash: null, grantUntil: null }
    if (change.kind === 'reset') {
      if (!user.staff) throw invalid()
      await tx.staffAccess.update({ where: { userId: id }, data: { ...reset, secret: null, recovery: [], lastStep: -1 } })
    } else {
      const data = { ...reset, role: change.role, active: change.active }
      await tx.staffAccess.upsert({ where: { userId: id }, update: data, create: { ...data, userId: id } })
    }
    await event(tx, actor, change.kind === 'reset' ? 'MFA_RESET' : 'STAFF_' + change.role + (change.active ? '_ACTIVE' : '_DISABLED'), 'SUCCESS', id)
  })
}
