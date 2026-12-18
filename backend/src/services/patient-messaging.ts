import { requireStep } from './staff.js'
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { authSigningKey } from '../config/auth.js'
import { prisma } from '../config/database.js'
import { Prisma, type AdminResource, type UserRole } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { enqueueNotifications } from './in-app-notifications.js'

type Actor = { id: string; role: UserRole }
const patientFields = {
  id: true, userId: true, fullName: true,
  user: { select: { fullName: true, role: true, emailVerifiedAt: true } },
  messagingVerification: { select: { linkedUserId: true, verifiedAt: true } },
  conversation: { select: { id: true, patientUserId: true } },
} satisfies Prisma.PatientProfileSelect
type SelectedPatient = Prisma.PatientProfileGetPayload<{ select: typeof patientFields }>

function eligible(patient: SelectedPatient) {
  return !!patient.userId && patient.user?.role === 'PATIENT' && !!patient.user.emailVerifiedAt && !!patient.messagingVerification?.verifiedAt
    && patient.messagingVerification.linkedUserId === patient.userId
    && (!patient.conversation || patient.conversation.patientUserId === patient.userId)
}
function patientSummary(patient: SelectedPatient) {
  return {
    id: patient.id, fullName: patient.user?.fullName ?? patient.fullName ?? 'Patient', hasAccount: !!patient.userId,
    eligible: eligible(patient), conversationId: eligible(patient) ? patient.conversation?.id ?? null : null,
  }
}
function unavailable() {
  return new HttpError(409, 'MESSAGING_NOT_VERIFIED', 'Messaging is unavailable until the patient account is securely verified.')
}
function missingConversation() {
  return new HttpError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.')
}

async function lockPatient(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${id}::uuid FOR UPDATE`
  const patient = await tx.patientProfile.findUnique({ where: { id }, select: patientFields })
  if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.')
  return patient
}
function challengeDigest(patientId: string, userId: string, code: string) {
  return createHmac('sha256', authSigningKey()).update(`vivaderma:messaging:${patientId}:${userId}:${code}`).digest('hex')
}
function audit(tx: Prisma.TransactionClient, resource: AdminResource, recordId: string, adminId: string, nextStatus: string) {
  return tx.adminStatusChange.create({ data: { resource, recordId, adminId, previousStatus: 'NONE', nextStatus } })
}

export function issueMessagingChallenge(userId: string) {
  return prisma.$transaction(async (tx) => {
    const selected = await tx.patientProfile.findUnique({ where: { userId }, select: { id: true } })
    if (!selected) throw unavailable()
    const patient = await lockPatient(tx, selected.id)
    if (patient.userId !== userId || patient.user?.role !== 'PATIENT' || eligible(patient)
      || !patient.user.emailVerifiedAt || (patient.conversation && patient.conversation.patientUserId !== userId)) throw unavailable()
    const code = String(randomInt(100_000_000)).padStart(8, '0')
    const expiresAt = new Date(Date.now() + 10 * 60_000)
    const state = { linkedUserId: userId, codeDigest: challengeDigest(patient.id, userId, code), expiresAt, verifiedAt: null }
    await tx.messagingVerification.upsert({
      where: { patientProfileId: patient.id }, create: { patientProfileId: patient.id, ...state }, update: state,
    })
    return { code, expiresAt }
  })
}

export function verifyMessagingAccount(patientId: string, adminId: string, code: string, sessionId: string) {
  return prisma.$transaction(async (tx) => {
    await requireStep(tx, adminId, sessionId, 'identity')
    const patient = await lockPatient(tx, patientId)
    const userId = patient.userId
    if (!userId || patient.user?.role !== 'PATIENT' || !patient.user.emailVerifiedAt || (patient.conversation && patient.conversation.patientUserId !== userId)) throw unavailable()
    if (eligible(patient)) throw new HttpError(409, 'MESSAGING_ALREADY_VERIFIED', 'This account is already verified for messaging.')
    const challenge = await tx.messagingVerification.findUnique({ where: { patientProfileId: patientId } })
    const proposed = Buffer.from(challengeDigest(patientId, userId, code), 'hex')
    if (!challenge?.codeDigest || challenge.linkedUserId !== userId || !challenge.expiresAt || challenge.expiresAt <= new Date()
      || !timingSafeEqual(Buffer.from(challenge.codeDigest, 'hex'), proposed)) {
      throw new HttpError(400, 'INVALID_MESSAGING_CODE', 'The code is invalid or expired.')
    }
    await tx.messagingVerification.update({ where: { patientProfileId: patientId }, data: {
      verifiedAt: new Date(), codeDigest: null, expiresAt: null,
    } })
    await audit(tx, 'MESSAGING_VERIFICATION', patientId, adminId, 'VERIFIED')
    return { ...patientSummary(patient), eligible: true }
  })
}

export async function adminMessagingEligibility(patientId: string) {
  const patient = await prisma.patientProfile.findUnique({ where: { id: patientId }, select: patientFields })
  if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.')
  return patientSummary(patient)
}

function nameSearch(search?: string): Prisma.PatientProfileWhereInput {
  if (!search) return {}
  const contains = { contains: search, mode: 'insensitive' as const }
  return { OR: [{ fullName: contains }, { user: { fullName: contains } }] }
}

export async function listMessagingPatients(page: number, limit: number, search?: string) {
  const where = { ...nameSearch(search), retiredAt: null }
  return prisma.$transaction(async (tx) => {
    const items = await tx.patientProfile.findMany({ where, select: patientFields,
      orderBy: [{ user: { fullName: 'asc' } }, { fullName: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit })
    const total = await tx.patientProfile.count({ where })
    return { items: items.map(patientSummary), total }
  }, { isolationLevel: 'RepeatableRead' })
}

function unreadBy(actor: Actor): Prisma.MessageWhereInput {
  return { senderRole: { not: actor.role }, receipts: { none: { userId: actor.id } } }
}

const eligibleConversations = Prisma.sql`
  FROM patient_conversations c
  JOIN patient_profiles p ON p.id = c.patient_profile_id AND p.user_id = c.patient_user_id
  JOIN users u ON u.id = p.user_id AND u.role = 'PATIENT'
  JOIN messaging_verifications v ON v.patient_profile_id = p.id AND v.linked_user_id = u.id AND v.verified_at IS NOT NULL`

export async function unreadPatientMessageCount(tx: Prisma.TransactionClient, adminId: string) {
  const [row] = await tx.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS total ${eligibleConversations}
    JOIN patient_messages m ON m.conversation_id = c.id
    WHERE m.sender_role = 'PATIENT' AND NOT EXISTS (
      SELECT 1 FROM message_read_receipts r WHERE r.message_id = m.id AND r.user_id = ${adminId}::uuid
    )`
  return row.total
}

export function listConversations(actor: Actor, page: number, limit: number, search?: string, unreadOnly = false) {
  return prisma.$transaction(async (tx) => {
    // Apply account pinning before counts and pagination.
    const eligibleJoin = Prisma.sql`
      ${eligibleConversations}
      WHERE u.full_name ILIKE ${'%' + (search ?? '') + '%'}
      ${unreadOnly ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM patient_messages m
        WHERE m.conversation_id = c.id AND m.sender_role <> ${actor.role}::"UserRole"
          AND NOT EXISTS (
            SELECT 1 FROM message_read_receipts r WHERE r.message_id = m.id AND r.user_id = ${actor.id}::uuid
          )
      )` : Prisma.empty}`
    const ids = await tx.$queryRaw<Array<{ id: string }>>`SELECT c.id ${eligibleJoin}
      ORDER BY c.updated_at DESC, c.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`
    const [count] = await tx.$queryRaw<Array<{ total: bigint }>>`SELECT count(*) AS total ${eligibleJoin}`
    const conversations = await tx.conversation.findMany({
      where: { id: { in: ids.map(({ id }) => id) } }, select: {
        id: true, updatedAt: true, patient: { select: patientFields },
        messages: { take: 1, orderBy: { ordinal: 'desc' }, select: { senderRole: true, createdAt: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    })
    const total = Number(count.total)
    const unread = await tx.message.groupBy({
      by: ['conversationId'], _count: { _all: true }, where: { ...unreadBy(actor), conversationId: { in: conversations.map(({ id }) => id) } },
    })
    const counts = new Map(unread.map(({ conversationId, _count }) => [conversationId, _count._all]))
    return { total, items: conversations.map(({ id, updatedAt, patient, messages }) => ({
      id, updatedAt, latest: messages[0] ?? null, patient: patientSummary(patient), unread: counts.get(id) ?? 0,
    })) }
  }, { isolationLevel: 'RepeatableRead' })
}

export function startConversation(patientId: string, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const patient = await lockPatient(tx, patientId)
    if (!eligible(patient) || !patient.userId) throw unavailable()
    if (patient.conversation) return { id: patient.conversation.id }
    const result = await tx.conversation.create({ data: { patientProfileId: patientId, patientUserId: patient.userId }, select: { id: true } })
    await audit(tx, 'PATIENT_CONVERSATION', result.id, adminId, 'CREATED')
    return result
  })
}

export async function ownMessaging(userId: string) {
  const patient = await prisma.patientProfile.findUnique({ where: { userId }, select: patientFields })
  if (!patient) return { eligible: false, conversationId: null }
  return { eligible: eligible(patient), conversationId: eligible(patient) ? patient.conversation?.id ?? null : null }
}

async function authorizedConversation(tx: Prisma.TransactionClient, actor: Actor, id: string, lock = false) {
  const conversation = await tx.conversation.findUnique({
    where: { id }, select: { patientProfileId: true, patientUserId: true, patient: { select: patientFields } },
  })
  if (!conversation || (actor.role === 'PATIENT' && conversation.patientUserId !== actor.id)) throw missingConversation()
  const patient = lock ? await lockPatient(tx, conversation.patientProfileId) : conversation.patient
  if (!eligible(patient) || conversation.patientUserId !== patient.userId) throw missingConversation()
  if (lock) await tx.$queryRaw`SELECT id FROM patient_conversations WHERE id = ${id}::uuid FOR UPDATE`
  return { patient, userId: conversation.patientUserId }
}

export async function assertMessagingConversation(actor: Actor, id: string) {
  if (actor.role !== 'ADMIN') throw new HttpError(403, 'FORBIDDEN', 'Voice transcription is available to clinic administrators.')
  await authorizedConversation(prisma, actor, id)
}

export function readConversation(actor: Actor, id: string, limit: number, before?: string) {
  return prisma.$transaction(async (tx) => {
    const { patient } = await authorizedConversation(tx, actor, id)
    const cursor = before ? await tx.message.findFirst({ where: { id: before, conversationId: id }, select: { ordinal: true } }) : null
    if (before && !cursor) throw missingConversation()
    const rows = await tx.message.findMany({
      where: { conversationId: id, ...(cursor ? { ordinal: { lt: cursor.ordinal } } : {}) },
      orderBy: { ordinal: 'desc' }, take: limit + 1,
      select: {
        id: true, senderRole: true, senderId: true, content: true, createdAt: true,
        receipts: { where: { user: { role: actor.role === 'ADMIN' ? 'PATIENT' : 'ADMIN' } },
          select: { readAt: true }, orderBy: { readAt: 'asc' }, take: 1 },
      },
    })
    const unread = await tx.message.count({ where: { conversationId: id, ...unreadBy(actor) } })
    const page = rows.slice(0, limit)
    const receipts = await tx.messageReadReceipt.findMany({
      where: { userId: actor.id, messageId: { in: page.map(({ id }) => id) } }, select: { messageId: true },
    })
    const viewed = new Set(receipts.map(({ messageId }) => messageId))
    return {
      patient: actor.role === 'ADMIN' ? patientSummary(patient) : undefined, unread,
      before: rows.length > limit ? page.at(-1)?.id ?? null : null,
      items: page.reverse().map(({ senderId, receipts, ...row }) => ({
        ...row, own: senderId === actor.id, readAt: receipts[0]?.readAt ?? null, viewed: viewed.has(row.id),
      })),
    }
  }, { isolationLevel: 'RepeatableRead' })
}

export function sendMessage(actor: Actor, id: string, input: { content: string; requestId: string }) {
  return prisma.$transaction(async (tx) => {
    const { userId } = await authorizedConversation(tx, actor, id, true)
    const key = { conversationId: id, senderId: actor.id, requestId: input.requestId }
    const previous = await tx.message.findUnique({ where: { conversationId_senderId_requestId: key }, select: { id: true, content: true } })
    if (previous) {
      if (previous.content !== input.content) throw new HttpError(409, 'MESSAGE_REQUEST_USED', 'Start a new message before changing a sent message.')
      return { id: previous.id }
    }
    const message = await tx.message.create({ data: { ...key, senderRole: actor.role, content: input.content }, select: { id: true } })
    await tx.conversation.update({ where: { id }, data: { updatedAt: new Date() }, select: { id: true } })
    const recipients = actor.role === 'ADMIN' ? [userId]
      : (await tx.user.findMany({ where: { role: 'ADMIN', staff: { active: true, role: { in: ['OWNER', 'CLINICIAN'] } } }, select: { id: true } })).map(({ id }) => id)
    await enqueueNotifications(tx, recipients, { type: 'PATIENT_MESSAGE', eventKey: 'message:' + message.id, resourceId: id })
    if (actor.role === 'ADMIN') await audit(tx, 'PATIENT_MESSAGE', message.id, actor.id, 'SENT')
    return message
  })
}

export function markConversationRead(actor: Actor, id: string, input: { through: string } | { viewed: string[] }) {
  return prisma.$transaction(async (tx) => {
    await authorizedConversation(tx, actor, id, true)
    let selection: Prisma.Sql
    if ('through' in input) {
      const boundary = await tx.message.findFirst({ where: { id: input.through, conversationId: id }, select: { ordinal: true } })
      if (!boundary) throw missingConversation()
      selection = Prisma.sql`m.ordinal <= ${boundary.ordinal}`
    } else {
      const ids = [...new Set(input.viewed)]
      const count = await tx.message.count({ where: { conversationId: id, id: { in: ids } } })
      if (count !== ids.length) throw missingConversation()
      selection = Prisma.sql`m.id IN (${Prisma.join(ids.map((messageId) => Prisma.sql`${messageId}::uuid`))})`
    }
    const incoming = Prisma.sql`m.conversation_id = ${id}::uuid AND m.sender_role <> ${actor.role}::"UserRole" AND ${selection}`
    await tx.$executeRaw`INSERT INTO message_read_receipts (message_id, user_id)
      SELECT m.id, ${actor.id}::uuid FROM patient_messages m WHERE ${incoming}
      ON CONFLICT (message_id, user_id) DO NOTHING`

    // Update queued alerts first so a concurrent dispatcher cannot move an unread alert past this receipt.
    const readAt = new Date()
    for (const table of [Prisma.raw('in_app_notification_jobs'), Prisma.raw('in_app_notifications')]) {
      await tx.$executeRaw`UPDATE ${table} n SET read_at = ${readAt}
        FROM patient_messages m WHERE ${incoming} AND n.recipient_id = ${actor.id}::uuid
        AND n.type = 'PATIENT_MESSAGE' AND n.resource_id = ${id}::uuid AND n.read_at IS NULL
        AND n.event_key = 'message:' || m.id::text`
    }
  })
}
