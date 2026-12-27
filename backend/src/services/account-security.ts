import { requireStep } from './staff.js'
import bcrypt from 'bcryptjs'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { accountEmailMode, currentAccountDigest, digestAction, enqueueAccountEmail } from './account-email.js'
import { hashPassword } from './auth.js'

export function invalidAccountLink() {
  return new HttpError(400, 'ACCOUNT_LINK_INVALID', 'This link is invalid or expired. Request a new one.')
}

export async function lockAccount(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`
}

export async function requestAccountEmail(email: string, kind: 'VERIFY', language: 'en' | 'ru') {
  if (accountEmailMode() === 'disabled') return
  await prisma.$transaction(async (tx) => {
    const account = await tx.user.findUnique({ where: { email }, select: { id: true } })
    if (!account) return
    await lockAccount(tx, account.id)
    const user = await tx.user.findUnique({ where: { id: account.id }, select: { id: true, role: true, email: true, emailVerifiedAt: true } })
    if (!user || user.role !== 'PATIENT' || user.email !== email || kind === 'VERIFY' && user.emailVerifiedAt) return
    const recent = await tx.accountAction.count({ where: { kind, userId: user.id, createdAt: { gt: new Date(Date.now() - 60_000) } } })
    if (recent) return
    await tx.accountAction.updateMany({ where: { kind, userId: user.id, state: 'PENDING' }, data: { state: 'REVOKED' } })
    await enqueueAccountEmail(tx, { kind, userId: user.id, email, language })
  })
}

export async function verifyAccountEmail(userId: string, token: string) {
  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId)
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, role: true } })
    if (user.role !== 'PATIENT') throw invalidAccountLink()
    const action = await tx.accountAction.findUnique({ where: { digest: digestAction(token) } })
    if (!action || !currentAccountDigest(action)) throw invalidAccountLink()
    const result = await tx.accountAction.updateMany({
      where: { id: action.id, state: 'PENDING', kind: 'VERIFY', userId, email: user.email, expiresAt: { gt: new Date() } },
      data: { state: 'ACCEPTED', acceptedAt: new Date() },
    })
    if (!result.count) throw invalidAccountLink()
    await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } })
    await tx.accountAction.updateMany({ where: { kind: 'VERIFY', userId, state: 'PENDING' }, data: { state: 'REVOKED' } })
  })
}

async function applyPassword(tx: Prisma.TransactionClient, userId: string, email: string, passwordHash: string, language: 'en' | 'ru') {
  await tx.user.update({ where: { id: userId }, data: { passwordHash, sessionVersion: { increment: 1 } } })
  await tx.authSession.deleteMany({ where: { userId } })
  await tx.accountAction.updateMany({ where: { userId, state: 'PENDING', kind: 'RESET' }, data: { state: 'REVOKED' } })
  if (accountEmailMode() !== 'disabled') await enqueueAccountEmail(tx, { kind: 'PASSWORD_CHANGED', email, userId, language })
}

export async function resetAccountPassword(token: string, password: string) {
  const action = await prisma.accountAction.findUnique({ where: { digest: digestAction(token) } })
  if (!action?.userId || action.kind !== 'RESET' || action.state !== 'PENDING' || action.expiresAt <= new Date() || !currentAccountDigest(action)) throw invalidAccountLink()
  const userId = action.userId
  const hash = await hashPassword(password)
  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId)
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, role: true } })
    if (user.role !== 'PATIENT') throw invalidAccountLink()
    const result = await tx.accountAction.updateMany({
      where: { id: action.id, email: user.email, state: 'PENDING', expiresAt: { gt: new Date() } },
      data: { state: 'ACCEPTED', acceptedAt: new Date() },
    })
    if (!result.count) throw invalidAccountLink()
    await applyPassword(tx, userId, user.email, hash, action.language === 'ru' ? 'ru' : 'en')
  })
}

export async function changeAccountPassword(userId: string, current: string, password: string, sessionId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, passwordHash: true } })
  if (!await bcrypt.compare(current, user.passwordHash)) throw new HttpError(401, 'INVALID_PASSWORD', 'The current password is incorrect.')
  const hash = await hashPassword(password)
  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId)
    if (await tx.user.count({ where: { id: userId, role: 'ADMIN' } })) await requireStep(tx, userId, sessionId, 'password')
    if (!await tx.user.count({ where: { id: userId, passwordHash: user.passwordHash } })) {
      throw new HttpError(409, 'PASSWORD_CHANGED', 'The password was already changed. Sign in again.')
    }
    await applyPassword(tx, userId, user.email, hash, 'en')
  })
}

export async function revokeAllAccountSessions(userId: string) {
  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId)
    await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } })
    await tx.authSession.deleteMany({ where: { userId } })
  })
}
