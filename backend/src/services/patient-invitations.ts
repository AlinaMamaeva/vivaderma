import { requireStep } from './staff.js'
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { authSigningKey } from '../config/auth.js'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { accountEmailMode, currentAccountDigest, digestAction, enqueueAccountEmail } from './account-email.js'
import { invalidAccountLink, lockAccount } from './account-security.js'

const details = { id: true, userId: true, email: true, retiredAt: true, user: { select: { email: true, emailVerifiedAt: true, role: true } } } as const
const history = { id: true, state: true, createdAt: true, expiresAt: true, acceptedAt: true, linkedAt: true,
  delivery: { select: { status: true } } } as const
const personEmail = (patient: { email: string | null; user: { email: string } | null }) =>
  (patient.user?.email ?? patient.email)?.toLowerCase().trim()

function cannotLink() {
  return new HttpError(409, 'ACCOUNT_LINK_CONFLICT', 'This profile cannot be linked automatically. The clinic must review its existing account and records.')
}

function linkCode(id: string, userId: string, patientId: string, code: string) {
  return createHmac('sha256', authSigningKey()).update('vivaderma:patient-link:' + [id, userId, patientId, code].join(':')).digest('hex')
}

async function audit(tx: Prisma.TransactionClient, resource: 'PATIENT_INVITATION' | 'PATIENT_ACCOUNT_LINK',
  patientId: string, adminId: string, from: string, to: string) {
  await tx.adminStatusChange.create({ data: { resource, recordId: patientId, adminId, previousStatus: from, nextStatus: to } })
}

export async function patientInvitations(patientId: string) {
  const patient = await prisma.patientProfile.findUnique({ where: { id: patientId }, select: {
    ...details, messagingVerification: { select: { linkedUserId: true, verifiedAt: true } },
  } })
  if (!patient || patient.retiredAt) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.')
  const items = await prisma.accountAction.findMany({ where: { patientId, kind: 'INVITE' }, select: history,
    orderBy: { createdAt: 'desc' }, take: 10 })
  return { email: personEmail(patient) ?? null, emailVerified: !!patient.user?.emailVerifiedAt, linked: !!patient.userId,
    identityVerified: !!patient.messagingVerification?.verifiedAt && patient.messagingVerification.linkedUserId === patient.userId,
    provider: accountEmailMode(),
    items: items.map((item) => ({ ...item, state: item.state === 'PENDING' && item.expiresAt <= new Date() ? 'EXPIRED' : item.state })),
  }
}

export async function findPendingMockInvitations(email: string) {
  if (process.env.NODE_ENV !== 'development' || accountEmailMode() !== 'mock') return []
  const invitations = await prisma.accountAction.findMany({
    where: {
      email, kind: 'INVITE', state: 'PENDING', linkedAt: null, expiresAt: { gt: new Date() },
      patient: {
        retiredAt: null,
        OR: [
          { userId: null, email: { equals: email, mode: 'insensitive' } },
          { user: { role: 'PATIENT', email } },
        ],
      },
    },
    select: { id: true, kind: true, email: true, language: true, digest: true },
  })
  return invitations.filter(currentAccountDigest)
}

export async function sendInvitation(patientId: string, adminId: string, resend: boolean, language: 'en' | 'ru', sessionId: string) {
  if (accountEmailMode() === 'disabled') throw new HttpError(503, 'EMAIL_UNAVAILABLE', 'Account email is unavailable.')
  await prisma.$transaction(async (tx) => {
    await requireStep(tx, adminId, sessionId, 'identity')
    await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${patientId}::uuid FOR UPDATE`
    const patient = await tx.patientProfile.findUnique({ where: { id: patientId }, select: details })
    if (!patient || patient.retiredAt) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.')
    const email = z.email().safeParse(personEmail(patient))
    if (!email.success || patient.user && patient.user.role !== 'PATIENT') throw cannotLink()
    const where = { kind: 'INVITE' as const, patientId, linkedAt: null, state: { in: ['PENDING' as const, 'ACCEPTED' as const] } }
    const existing = await tx.accountAction.findFirst({ where, orderBy: { createdAt: 'desc' } })
    const now = new Date()
    if (existing && existing.expiresAt > now && (!resend || +now - +existing.createdAt < 60000)) {
      throw new HttpError(409, 'INVITATION_EXISTS', 'An invitation is already active. Wait before sending a replacement.')
    }
    await tx.accountAction.updateMany({ where, data: { state: 'REVOKED', codeDigest: null, codeExpiresAt: null } })
    await enqueueAccountEmail(tx, { kind: 'INVITE', patientId, email: email.data, language })
    await audit(tx, 'PATIENT_INVITATION', patientId, adminId, existing?.state ?? 'NONE', 'PENDING')
  })
  return patientInvitations(patientId)
}

export async function revokeInvitation(patientId: string, id: string, adminId: string, sessionId: string) {
  await prisma.$transaction(async (tx) => {
    await requireStep(tx, adminId, sessionId, 'identity')
    await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${patientId}::uuid FOR UPDATE`
    const result = await tx.accountAction.updateMany({
      where: { id, patientId, kind: 'INVITE', state: { in: ['PENDING', 'ACCEPTED'] }, linkedAt: null },
      data: { state: 'REVOKED', codeDigest: null, codeExpiresAt: null },
    })
    if (!result.count) throw invalidAccountLink()
    await audit(tx, 'PATIENT_INVITATION', patientId, adminId, 'OPEN', 'REVOKED')
  })
}

export async function acceptInvitation(userId: string, token: string) {
  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId)
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, email: true, emailVerifiedAt: true } })
    if (user.role !== 'PATIENT' || !user.emailVerifiedAt) throw new HttpError(403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email before accepting the invitation.')
    const action = await tx.accountAction.findUnique({ where: { digest: digestAction(token) } })
    if (!action?.patientId || action.kind !== 'INVITE' || action.email !== user.email || !currentAccountDigest(action)) throw invalidAccountLink()
    await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${action.patientId}::uuid FOR UPDATE`
    const patient = await tx.patientProfile.findUnique({ where: { id: action.patientId }, select: details })
    if (!patient || patient.retiredAt || personEmail(patient) !== user.email || (patient.userId && patient.userId !== userId)) throw invalidAccountLink()
    const result = await tx.accountAction.updateMany({
      where: { id: action.id, state: 'PENDING', expiresAt: { gt: new Date() } },
      data: { userId, state: 'ACCEPTED', acceptedAt: new Date() },
    })
    if (!result.count) throw invalidAccountLink()
  })
}

export async function acceptedInvitations(userId: string) {
  return prisma.accountAction.findMany({ where: {
    userId, kind: 'INVITE', state: 'ACCEPTED', expiresAt: { gt: new Date() }, linkedAt: null,
  }, select: { id: true, acceptedAt: true, expiresAt: true }, orderBy: { acceptedAt: 'desc' }, take: 10 })
}

export async function issueInvitationCode(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    const action = await tx.accountAction.findFirst({ where: {
      id, userId, kind: 'INVITE', state: 'ACCEPTED', linkedAt: null, expiresAt: { gt: new Date() },
      user: { role: 'PATIENT', emailVerifiedAt: { not: null } },
    } })
    if (!action?.patientId) throw invalidAccountLink()
    const code = String(randomInt(100_000_000)).padStart(8, '0')
    const expiresAt = new Date(Math.min(Date.now() + 600_000, +action.expiresAt))
    const updated = await tx.accountAction.updateMany({ where: {
      id, state: 'ACCEPTED', linkedAt: null, userId, expiresAt: { gt: new Date() },
      OR: [{ codeExpiresAt: null }, { codeExpiresAt: { lt: new Date(Date.now() + 540_000) } }],
    }, data: { codeDigest: linkCode(id, userId, action.patientId, code), codeExpiresAt: expiresAt } })
    if (!updated.count) throw new HttpError(429, 'LINK_CODE_LIMIT', 'Wait before requesting another linking code.')
    return { code, expiresAt }
  })
}

export async function approveInvitationLink(patientId: string, id: string, code: string, adminId: string, sessionId: string) {
  await prisma.$transaction(async (tx) => {
    await requireStep(tx, adminId, sessionId, 'identity')
    const action = await tx.accountAction.findUnique({ where: { id } })
    if (!action?.userId || action.patientId !== patientId || action.kind !== 'INVITE') throw invalidAccountLink()
    const userId = action.userId
    await lockAccount(tx, userId)
    const account = await tx.user.findUnique({ where: { id: userId }, select: { role: true, email: true, emailVerifiedAt: true, fullName: true } })
    if (!account?.emailVerifiedAt || account.role !== 'PATIENT' || account.email !== action.email) throw invalidAccountLink()

    const source = await tx.patientProfile.findUnique({ where: { userId }, select: { id: true } })
    const ids = [...new Set([patientId, ...(source ? [source.id] : [])])].sort()
    for (const profileId of ids) await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${profileId}::uuid FOR UPDATE`
    const target = await tx.patientProfile.findUnique({ where: { id: patientId }, select: { ...details,
      conversation: { select: { patientUserId: true } }, messagingVerification: { select: { linkedUserId: true } },
    } })
    if (!target || target.retiredAt || personEmail(target) !== account.email || target.userId && target.userId !== userId ||
      target.conversation && target.conversation.patientUserId !== userId ||
      target.messagingVerification && target.messagingVerification.linkedUserId !== userId) throw cannotLink()
    const current = await tx.accountAction.findUniqueOrThrow({ where: { id }, select: { codeDigest: true } })
    const candidate = Buffer.from(linkCode(id, userId, patientId, code), 'hex')
    if (!current.codeDigest || !timingSafeEqual(Buffer.from(current.codeDigest, 'hex'), candidate)) throw invalidAccountLink()
    const consumed = await tx.accountAction.updateMany({
      where: { id, state: 'ACCEPTED', linkedAt: null, codeDigest: current.codeDigest,
        expiresAt: { gt: new Date() }, codeExpiresAt: { gt: new Date() } },
      data: { linkedAt: new Date(), codeDigest: null, codeExpiresAt: null },
    })
    if (!consumed.count) throw invalidAccountLink()
    if (source && source.id !== patientId) {
      const stub = await tx.patientProfile.findFirst({ where: {
        id: source.id, userId, fullName: null, email: null, phone: null, appointments: { none: {} }, visits: { none: {} },
        carePlans: { none: {} }, photos: { none: {} }, routineCompletions: { none: {} }, routineFeedback: { none: {} },
        conversation: null, messagingVerification: null, invitations: { none: {} },
      }, select: { id: true } })
      if (!stub) throw cannotLink()
      await tx.patientProfile.update({ where: { id: stub.id }, data: { userId: null, fullName: account.fullName, email: account.email, retiredAt: new Date() } })
    }
    await tx.patientProfile.update({ where: { id: patientId }, data: { userId, fullName: null, email: null } })
    await tx.messagingVerification.upsert({ where: { patientProfileId: patientId },
      create: { patientProfileId: patientId, linkedUserId: userId, verifiedAt: new Date() },
      update: { linkedUserId: userId, verifiedAt: new Date(), codeDigest: null, expiresAt: null } })
    await audit(tx, 'PATIENT_ACCOUNT_LINK', patientId, adminId, 'ACCEPTED', 'LINKED')
  })
}
