import { hostedBooking } from '../config/environment.js'
import { enqueueAppointmentNotice } from './account-email.js'
import { clinicTimeZone } from './clinic-schedule.js'
import { unreadPatientMessageCount } from './patient-messaging.js'
import { ordersToFulfill } from './orders.js'
import { stockFilters } from './shop.js'
import { smsReminder } from './sms-queue.js'
import { bookingSettings } from '../config/booking.js'
import { notifyPatient } from './in-app-notifications.js'
import { prisma } from '../config/database.js'
import { type AdminResource, type AppointmentStatus, type CallbackStatus, type CustomerRequest, Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { AppointmentFilters, CallbackFilters, MessageFilters } from '../schemas/admin.js'
import { clinicDateKey } from './booking-schedule.js'

const appointmentDetails = {
  id: true, clientName: true, email: true, phone: true, startsAt: true, endsAt: true,
  status: true, treatmentName: true, treatmentPriceCents: true, treatmentDuration: true,
} as const
const schedulePreview = { clientName: true, startsAt: true, status: true, treatmentName: true } as const
const messagePreview = { id: true, fullName: true, email: true, subject: true, createdAt: true, isRead: true } as const

function pageArgs({ page, limit }: { page: number; limit: number }) {
  return { skip: (page - 1) * limit, take: limit }
}

export function adminOverview(adminId: string) {
  return prisma.$transaction(async tx => {
    const timeZone = await clinicTimeZone(tx)
    const asOf = new Date()
    const appointmentDate = new Date(clinicDateKey(asOf, timeZone) + 'T00:00:00Z')
    const schedule = await tx.appointment.findMany({
      where: { appointmentDate, status: { not: 'CANCELLED' } },
      select: schedulePreview, orderBy: { startsAt: 'asc' },
    })
    const messages = await tx.contactMessage.findMany({
      select: { fullName: true, subject: true, createdAt: true, isRead: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 5,
    })
    const stats = {
      todayAppointments: schedule.length,
      pendingAppointments: await tx.appointment.count({ where: { status: 'PENDING' } }),
      registeredPatients: await tx.patientProfile.count({ where: { retiredAt: null, userId: { not: null } } }),
      unreadMessages: await tx.contactMessage.count({ where: { isRead: false } }),
      pendingCallbacks: await tx.customerRequest.count({ where: { kind: 'callback', callbackStatus: 'PENDING' } }),
      unreadPatientMessages: await unreadPatientMessageCount(tx, adminId),
      ordersToFulfill: await tx.order.count({ where: ordersToFulfill }),
      activeProducts: await tx.product.count({ where: { status: 'ACTIVE' } }),
      lowStockProducts: await tx.product.count({ where: stockFilters.low }),
    }
    return {
      timeZone, asOf, stats, messages,
      schedule: schedule.map(({ treatmentName, ...item }) => ({ ...item, treatment: { name: treatmentName } })),
    }
  }, { isolationLevel: 'RepeatableRead' })
}

function serializeAppointment({ treatmentName, ...item }: Prisma.AppointmentGetPayload<{ select: typeof appointmentDetails }>) {
  return { ...item, treatment: { name: treatmentName } }
}

export async function listAdminAppointments(filters: AppointmentFilters) {
  const contains = filters.search ? { contains: filters.search, mode: 'insensitive' as const } : undefined
  const where: Prisma.AppointmentWhereInput = {
    status: filters.status,
    appointmentDate: filters.from || filters.to ? {
      gte: filters.from ? new Date(filters.from + 'T00:00:00Z') : undefined,
      lte: filters.to ? new Date(filters.to + 'T00:00:00Z') : undefined,
    } : undefined,
    OR: contains ? [{ clientName: contains }, { email: contains }, { phone: contains }, { treatmentName: contains }] : undefined,
  }
  const { items, total, groups } = await prisma.$transaction(async (tx) => {
    const items = await tx.appointment.findMany({
      where, select: appointmentDetails, ...pageArgs(filters),
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    })
    const total = await tx.appointment.count({ where })
    const groups = await tx.appointment.groupBy({ by: ['status'], _count: { _all: true } })
    return { items, total, groups }
  }, { isolationLevel: 'RepeatableRead' })
  const counts = Object.fromEntries(groups.map(({ status, _count }) => [status, _count._all]))
  return {
    items: items.map(serializeAppointment), total, timeZone: bookingSettings.timeZone,
    stats: { total: groups.reduce((sum, group) => sum + group._count._all, 0), pending: counts.PENDING ?? 0,
      confirmed: counts.CONFIRMED ?? 0, cancelled: counts.CANCELLED ?? 0 },
  }
}

export async function adminAppointment(id: string) {
  const item = await prisma.appointment.findUnique({ where: { id }, select: appointmentDetails })
  if (!item) throw new HttpError(404, 'NOT_FOUND', 'Appointment not found.')
  return { appointment: serializeAppointment(item), timeZone: bookingSettings.timeZone }
}

export async function listAdminMessages(filters: MessageFilters) {
  const { search, status } = filters
  const match = { contains: search?.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
  const scope = search ? { OR: [{ fullName: match }, { email: match }, { subject: match }] } : {}
  const where = { ...scope, isRead: status === undefined ? undefined : status === 'READ' }

  return prisma.$transaction(async tx => {
    async function counts(filter: Prisma.ContactMessageWhereInput) {
      const rows = await tx.contactMessage.groupBy({ by: ['isRead'], where: filter, _count: true })
      const read = rows.find(row => row.isRead)?._count ?? 0
      const unread = rows.find(row => !row.isRead)?._count ?? 0
      return { all: read + unread, read, unread }
    }
    const stats = await counts({})
    const tabs = search ? await counts(scope) : stats
    const total = status === 'READ' ? tabs.read : status === 'UNREAD' ? tabs.unread : tabs.all
    const rows = await tx.contactMessage.findMany({
      where, select: { ...messagePreview, message: true }, ...pageArgs(filters),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    const items = rows.map(({ message, ...item }) => {
      const text = Array.from(message.replace(/\s+/g, ' ').trim())
      return { ...item, preview: text.slice(0, 100).join('') + (text.length > 100 ? '…' : '') }
    })
    return { items, total, stats, tabs }
  }, { isolationLevel: 'RepeatableRead' })
}

export async function adminMessage(id: string) {
  const message = await prisma.contactMessage.findUnique({ where: { id }, select: { ...messagePreview, message: true } })
  if (!message) throw new HttpError(404, 'NOT_FOUND', 'Message not found.')
  return message
}

export async function listAdminCallbacks(filters: CallbackFilters) {
  const { search, status } = filters
  const { skip, take } = pageArgs(filters)
  // Submitted numbers retain their original formatting. Compare digits without changing stored values.
  const digits = search && /^[+\d(). -]+$/.test(search) ? search.replace(/\D/g, '') : ''
  const phone = digits ? Prisma.sql`OR strpos(regexp_replace(phone, '[^0-9]', '', 'g'), ${digits}) > 0` : Prisma.empty
  const matches = search ? Prisma.sql`(
    strpos(lower(name), lower(${search})) > 0 OR strpos(lower(email), lower(${search})) > 0 ${phone}
  )` : Prisma.sql`TRUE`
  const selected = status ? Prisma.sql`AND callback_status = ${status}::"CallbackStatus"` : Prisma.empty
  type Row = Pick<CustomerRequest, 'id' | 'name' | 'email' | 'phone' | 'createdAt'> & { callbackStatus: CallbackStatus }

  return prisma.$transaction(async tx => {
    const counts = await tx.$queryRaw<{ status: CallbackStatus; count: number; matching: number }[]>`
      SELECT callback_status AS status, count(*)::int AS count, count(*) FILTER (WHERE ${matches})::int AS matching
      FROM customer_requests WHERE kind = 'callback' GROUP BY callback_status`
    const stats = { all: 0, PENDING: 0, IN_PROGRESS: 0, COMPLETED: 0 }
    const tabs = { ...stats }
    for (const row of counts) {
      stats[row.status] = row.count
      stats.all += row.count
      tabs[row.status] = row.matching
      tabs.all += row.matching
    }
    const items = await tx.$queryRaw<Row[]>`
      SELECT id, name, email, phone, created_at AS "createdAt", callback_status AS "callbackStatus"
      FROM customer_requests WHERE kind = 'callback' AND ${matches} ${selected}
      ORDER BY created_at DESC, id DESC LIMIT ${take} OFFSET ${skip}`
    return { items, total: tabs[status ?? 'all'], stats, tabs }
  }, { isolationLevel: 'RepeatableRead' })
}

function audit(tx: Prisma.TransactionClient, resource: AdminResource, recordId: string, adminId: string, previousStatus: string, nextStatus: string) {
  return tx.adminStatusChange.create({ data: { resource, recordId, adminId, previousStatus, nextStatus }, select: { id: true } })
}

function ensureUpdated(count: number) {
  if (count !== 1) throw new HttpError(409, 'STATUS_CHANGED', 'This record has changed. Refresh and try again.')
}

const appointmentTransitions: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['CANCELLED', 'COMPLETED'],
  CANCELLED: [],
  COMPLETED: [],
}

export function updateAppointmentStatus(id: string, status: AppointmentStatus, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const appointment = await tx.appointment.findUnique({ where: { id }, select: { status: true, patientProfileId: true, startsAt: true, patientProfile: { select: { userId: true } } } })
    if (!appointment) throw new HttpError(404, 'NOT_FOUND', 'Appointment not found.')
    if (!appointmentTransitions[appointment.status].includes(status)) {
      throw new HttpError(409, 'INVALID_STATUS_TRANSITION', 'This appointment cannot move to the selected status.')
    }

    const result = await tx.appointment.updateMany({ where: { id, status: appointment.status }, data: { status } })
    ensureUpdated(result.count)
    await audit(tx, 'APPOINTMENT', id, adminId, appointment.status, status)
    const type = status === 'CONFIRMED' ? 'APPOINTMENT_CONFIRMED' : status === 'CANCELLED' ? 'APPOINTMENT_CANCELLED' : 'APPOINTMENT_UPDATED'
    if (status === 'CONFIRMED' || status === 'CANCELLED') await enqueueAppointmentNotice(tx, id)
    await notifyPatient(tx, appointment.patientProfileId, { type, eventKey: 'appointment:' + id + ':' + status, resourceId: id })
    if (!hostedBooking && status === 'CONFIRMED') await smsReminder(tx, id, appointment.patientProfile?.userId, appointment.startsAt)
    else if (!hostedBooking) await tx.smsJob.updateMany({ where: { resourceId: id, event: 'APPOINTMENT_REMINDER', status: 'PENDING' },
      data: { status: 'CANCELLED', failure: 'APPOINTMENT_CHANGED' } })
  })
}

export function updateMessageRead(id: string, isRead: boolean, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const message = await tx.contactMessage.findUnique({ where: { id }, select: { isRead: true } })
    if (!message) throw new HttpError(404, 'NOT_FOUND', 'Message not found.')
    if (message.isRead === isRead) return

    const result = await tx.contactMessage.updateMany({ where: { id, isRead: message.isRead }, data: { isRead } })
    ensureUpdated(result.count)
    await audit(tx, 'CONTACT_MESSAGE', id, adminId, message.isRead ? 'READ' : 'UNREAD', isRead ? 'READ' : 'UNREAD')
  })
}

export function updateCallbackStatus(id: string, status: CallbackStatus, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.customerRequest.findFirst({ where: { id, kind: 'callback' }, select: { callbackStatus: true } })
    if (!request?.callbackStatus) throw new HttpError(404, 'NOT_FOUND', 'Callback request not found.')
    if (request.callbackStatus === status) return

    const result = await tx.customerRequest.updateMany({ where: { id, kind: 'callback', callbackStatus: request.callbackStatus }, data: { callbackStatus: status } })
    ensureUpdated(result.count)
    await audit(tx, 'CALLBACK_REQUEST', id, adminId, request.callbackStatus, status)
  })
}
