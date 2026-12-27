import { bookingPreview, messagingPreview } from '../config/environment.js'
import { enqueueSms } from './sms-queue.js'
import { prisma } from '../config/database.js'
import { Prisma, type NotificationType, type UserRole } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'

type NotificationInput = { type: NotificationType; eventKey: string; resourceId: string }
type Owner = { id: string; role: UserRole }

export async function enqueueNotifications(tx: Prisma.TransactionClient, recipients: string[], data: NotificationInput) {
  if ((bookingPreview && !messagingPreview) || !recipients.length) return
  await tx.notificationJob.createMany({ data: recipients.map((recipientId) => ({ recipientId, ...data })), skipDuplicates: true })
  const { type, eventKey, resourceId } = data
  if (type === 'PATIENT_MESSAGE' || type === 'VISIT_PUBLISHED' || type === 'SKINCARE_PLAN_PUBLISHED' ||
    type === 'APPOINTMENT_CONFIRMED' || type === 'APPOINTMENT_CANCELLED') {
    for (const userId of recipients) await enqueueSms(tx, userId, type, resourceId, eventKey + ':sms:' + userId)
  }
}

export async function notifyPatient(tx: Prisma.TransactionClient, patientProfileId: string | null, data: NotificationInput) {
  if (!patientProfileId) return
  const patient = await tx.patientProfile.findFirst({ where: { id: patientProfileId, user: { role: 'PATIENT' } }, select: { userId: true } })
  if (patient?.userId) await enqueueNotifications(tx, [patient.userId], data)
}

export async function dispatchNotifications(recipientId?: string, limit = 100) {
  return prisma.$transaction(async (tx) => {
    const filter = recipientId ? Prisma.sql`WHERE recipient_id = ${recipientId}::uuid` : Prisma.empty
    const jobs = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM in_app_notification_jobs ${filter} ORDER BY created_at, id LIMIT ${limit} FOR UPDATE SKIP LOCKED`
    if (!jobs.length) return 0
    const where = { id: { in: jobs.map(({ id }) => id) } }
    const entries = await tx.notificationJob.findMany({ where, omit: { id: true } })
    await tx.notification.createMany({ data: entries, skipDuplicates: true })
    await tx.notificationJob.deleteMany({ where })
    return entries.length
  })
}

const patientTargets: Partial<Record<NotificationType, string>> = {
  VISIT_PUBLISHED: '/account/treatment-history',
  SKINCARE_PLAN_PUBLISHED: '/account/skincare-routine',
  PRIVATE_PHOTO_PUBLISHED: '/account/photos',
  APPOINTMENT_CONFIRMED: '/account/appointments',
  APPOINTMENT_CANCELLED: '/account/appointments',
  APPOINTMENT_UPDATED: '/account/appointments',
}
const titles: Record<NotificationType, string> = {
  PATIENT_MESSAGE: 'You have a new private message.',
  VISIT_PUBLISHED: 'A new visit record is available.',
  SKINCARE_PLAN_PUBLISHED: 'Your skincare plan has been updated.',
  PATIENT_PHOTO_SUBMITTED: 'A patient submitted a skin progress photo for review.',
  PRIVATE_PHOTO_PUBLISHED: 'New progress photos are available.',
  APPOINTMENT_CONFIRMED: 'Your appointment was confirmed.',
  APPOINTMENT_CANCELLED: 'Your appointment was cancelled.',
  APPOINTMENT_UPDATED: 'An appointment status changed.',
}

export async function listNotifications(owner: Owner, page: number, limit: number, filter: 'all' | 'unread' | 'read' = 'all') {
  await dispatchNotifications(owner.id)
  const recipient = { recipientId: owner.id }
  const where: Prisma.NotificationWhereInput = {
    ...recipient,
    ...(filter === 'unread' ? { readAt: null } : filter === 'read' ? { readAt: { not: null } } : {}),
  }
  const { items, total, unread } = await prisma.$transaction(async (tx) => {
    const items = await tx.notification.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, type: true, resourceId: true, readAt: true, createdAt: true } })
    const total = await tx.notification.count({ where })
    const unread = await tx.notification.count({ where: { ...recipient, readAt: null } })
    return { items, total, unread }
  }, { isolationLevel: 'RepeatableRead' })
  return {
    unread, total,
    items: items.map(({ id, type, createdAt, readAt, resourceId }) => ({
      id, type, createdAt, readAt, text: titles[type],
      href: type === 'PATIENT_MESSAGE'
        ? owner.role === 'ADMIN' ? `/admin/patient-messages/${resourceId}` : '/account/messages'
        : type === 'PATIENT_PHOTO_SUBMITTED' && owner.role === 'ADMIN'
          ? `/admin/patients/${resourceId}/photos#patient-submitted-photos`
          : owner.role === 'PATIENT' && patientTargets[type] ? `${patientTargets[type]}?record=${resourceId}` : null,
    })),
  }
}

export async function markNotificationsRead(ownerId: string, id?: string) {
  const where = { recipientId: ownerId, ...(id ? { id } : {}) }
  if (id && !(await prisma.notification.findFirst({ where, select: { id: true } }))) {
    throw new HttpError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.')
  }
  const readAt = new Date()
  await prisma.$transaction(async (tx) => {
    if (!id) await tx.notificationJob.updateMany({ where: { recipientId: ownerId, createdAt: { lte: readAt }, readAt: null }, data: { readAt } })
    await tx.notification.updateMany({ where: { ...where, createdAt: { lte: readAt }, readAt: null }, data: { readAt } })
  })
}
