import { hostedBooking, staffPortal } from '../config/environment.js'
import { currentAccountDigest, digestAction } from './account-email.js'
import { lockRegistrationEmail } from './account-intake.js'
import { openFactor } from './staff-crypto.js'
import { randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import { authSettings, authSigningKey } from '../config/auth.js'
import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { loginSchema, registrationCompleteSchema } from '../schemas/auth.js'

export const publicUser = { id: true, fullName: true, email: true, role: true, emailVerifiedAt: true } as const
export type AuthUser = Prisma.UserGetPayload<{ select: typeof publicUser }>

type AccountCredentials = AuthUser & { sessionVersion: number }
const credentialUser = { ...publicUser, sessionVersion: true } as const
const cost = 12
const staffAudience = 'vivaderma-staff-mfa-v1'
const tokenClaims = z.object({ aud: z.string(), sub: z.uuid(), jti: z.uuid() })
let dummyHash: Promise<string> | undefined

export function hashPassword(password: string) {
  return bcrypt.hash(password, cost)
}

function invalidRegistration() {
  return new HttpError(400, 'ACCOUNT_LINK_INVALID', 'This registration link is invalid or expired. Request a new one.')
}

function usableRegistration(action: Awaited<ReturnType<typeof prisma.accountAction.findUnique>> | null) {
  return !!action && action.kind === 'REGISTER' && action.state === 'PENDING' && !action.userId &&
    !action.patientId && action.expiresAt > new Date() && currentAccountDigest(action)
}

export async function verifyRegistration(token: string) {
  const action = await prisma.accountAction.findUnique({ where: { digest: digestAction(token) } })
  if (!action || !usableRegistration(action) || await prisma.user.count({ where: { email: action.email } })) {
    throw invalidRegistration()
  }
}

export async function completeRegistration(input: z.infer<typeof registrationCompleteSchema>) {
  const action = await prisma.accountAction.findUnique({ where: { digest: digestAction(input.token) } })
  if (!action || !usableRegistration(action)) throw invalidRegistration()
  // No password hashing for invalid or expired links. Password work is
  // independently bounded at the route, outside the database transaction.
  const passwordHash = await hashPassword(input.password)
  try {
    return await prisma.$transaction(async tx => {
      await lockRegistrationEmail(tx, action.email)
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`
      if (await tx.user.count({ where: { email: action.email } })) throw invalidRegistration()
      const accepted = await tx.accountAction.updateMany({ where: {
        id: action.id, email: action.email, digest: digestAction(input.token), kind: 'REGISTER',
        state: 'PENDING', userId: null, patientId: null, expiresAt: { gt: now },
      }, data: { state: 'ACCEPTED', acceptedAt: now } })
      if (accepted.count !== 1) throw invalidRegistration()
      // Prisma includes role even when omitted. Hosted SQL privileges deliberately
      // exclude it, so use the database PATIENT default and check it in this transaction.
      const id = randomUUID()
      if (hostedBooking) {
        await tx.$executeRaw`INSERT INTO users(id,full_name,email,password_hash,email_verified_at,updated_at)
          VALUES (${id}::uuid,${input.fullName},${action.email},${passwordHash},${now},${now})`
        await tx.patientProfile.create({ data: { userId: id }, select: { id: true } })
      }
      const user = hostedBooking ? await tx.user.findUniqueOrThrow({ where: { id }, select: credentialUser })
        : await tx.user.create({ data: {
          email: action.email, fullName: input.fullName, passwordHash, role: 'PATIENT',
          emailVerifiedAt: now, patientProfile: { create: {} },
        }, select: credentialUser })
      if (user.role !== 'PATIENT') throw invalidRegistration()
      await tx.accountAction.update({ where: { id: action.id }, data: { userId: user.id } })
      await tx.accountAction.updateMany({ where: { kind: 'REGISTER', email: action.email, userId: null, state: 'PENDING' },
        data: { state: 'REVOKED' } })
      return user
    })
  } catch (error) {
    // The unique email constraint also fences account creation by other
    // legitimate workflows. Never modify or sign in as an existing account.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw invalidRegistration()
    throw error
  }
}

export async function authenticate(input: z.infer<typeof loginSchema>): Promise<AccountCredentials> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...credentialUser, passwordHash: true },
  })
  dummyHash ??= hashPassword(randomBytes(32).toString('hex'))
  const hash = user?.passwordHash ?? await dummyHash
  const valid = await bcrypt.compare(input.password, hash)
  if (!user || !valid || (staffPortal && user.role !== 'ADMIN')) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.')
  }

  const { passwordHash: _hash, ...account } = user
  return account
}

export async function issueSession(userId: string, sessionVersion: number) {
  authSigningKey()
  const expiration = Math.floor(Date.now() / 1000) + authSettings.lifetimeSeconds
  const session = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`
    if (!await tx.user.count({ where: { id: userId, sessionVersion, role: 'PATIENT' } })) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Sign in with your current password.')
    }
    return tx.authSession.create({ data: { userId, expiresAt: new Date(expiration * 1000) }, select: { id: true } })
  })

  return signSession(userId, session.id, expiration)
}

export function signSession(userId: string, sessionId: string, expiration: number, staff = false) {
  const key = authSigningKey()
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setJti(sessionId)
    .setIssuedAt()
    .setIssuer(authSettings.issuer)
    .setAudience(staff ? staffAudience : authSettings.audience)
    .setExpirationTime(expiration)
    .sign(key)
}

export async function sessionFromToken(token: string | undefined) {
  if (!token) return null
  const key = authSigningKey()
  let claims: z.infer<typeof tokenClaims>
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'],
      typ: 'JWT',
      issuer: authSettings.issuer,
      audience: [authSettings.audience, staffAudience],
      requiredClaims: ['exp', 'iat', 'sub', 'jti'],
    })
    claims = tokenClaims.parse(payload)
  } catch {
    return null
  }

  const row = await prisma.authSession.findFirst({
    where: { id: claims.jti, userId: claims.sub, expiresAt: { gt: new Date() } },
    select: { id: true, staffVersion: true, mfaAt: true, activityAt: true, createdAt: true,
      user: { select: { ...publicUser, sessionVersion: true, staff: { select: { role: true, active: true, secret: true } } } } },
  })
  if (!row) return null
  const { staff, sessionVersion, ...user } = row.user
  if (staffPortal && user.role !== 'ADMIN') return null
  if (user.role === 'PATIENT') return row.mfaAt || claims.aud !== authSettings.audience ? null : { id: row.id, user }
  if (claims.aud !== staffAudience || !staff?.active || !staff.secret || row.staffVersion !== sessionVersion || !row.mfaAt || !row.activityAt ||
    Date.now() - +row.activityAt >= 900000 || Date.now() - +row.createdAt >= 28800000) return null
  openFactor(user.id, staff.secret)
  return { id: row.id, user: { ...user, staffRole: staff.role } }
}

export async function revokeSession(id: string) {
  await prisma.authSession.deleteMany({ where: { id } })
}
