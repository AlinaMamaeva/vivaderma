import { accountEmailMode, enqueueAccountEmail } from './account-email.js'
import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import { authSettings, authSigningKey } from '../config/auth.js'
import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { loginSchema, registerSchema } from '../schemas/auth.js'

export const publicUser = { id: true, fullName: true, email: true, role: true, emailVerifiedAt: true } as const
export type AuthUser = Prisma.UserGetPayload<{ select: typeof publicUser }>

type AccountCredentials = AuthUser & { sessionVersion: number }
const credentialUser = { ...publicUser, sessionVersion: true } as const
const cost = 12
const tokenClaims = z.object({ sub: z.uuid(), jti: z.uuid() })
let dummyHash: Promise<string> | undefined

export function hashPassword(password: string) {
  return bcrypt.hash(password, cost)
}

export async function registerPatient(input: z.infer<typeof registerSchema>) {
  const { fullName, email, password } = input
  const passwordHash = await hashPassword(password)

  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { fullName, email, passwordHash, role: 'PATIENT', patientProfile: { create: {} } },
        select: credentialUser,
      })
      if (accountEmailMode() !== 'disabled') await enqueueAccountEmail(tx, { kind: 'VERIFY', userId: user.id, email })
      return user
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(409, 'EMAIL_IN_USE', 'An account already uses this email address.')
    }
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
  if (!user || !valid) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.')
  }

  const { passwordHash: _hash, ...account } = user
  return account
}

export async function issueSession(userId: string, sessionVersion: number) {
  const key = authSigningKey()
  const expiration = Math.floor(Date.now() / 1000) + authSettings.lifetimeSeconds
  const session = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`
    if (!await tx.user.count({ where: { id: userId, sessionVersion } })) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Sign in with your current password.')
    }
    return tx.authSession.create({ data: { userId, expiresAt: new Date(expiration * 1000) }, select: { id: true } })
  })

  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setJti(session.id)
    .setIssuedAt()
    .setIssuer(authSettings.issuer)
    .setAudience(authSettings.audience)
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
      audience: authSettings.audience,
      requiredClaims: ['exp', 'iat', 'sub', 'jti'],
    })
    claims = tokenClaims.parse(payload)
  } catch {
    return null
  }

  return prisma.authSession.findFirst({
    where: { id: claims.jti, userId: claims.sub, expiresAt: { gt: new Date() } },
    select: { id: true, user: { select: publicUser } },
  })
}

export async function revokeSession(id: string) {
  await prisma.authSession.deleteMany({ where: { id } })
}
