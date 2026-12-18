import { requireStep } from './staff.js'
import { bookingSettings } from '../config/booking.js'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { profileId, type AdminProfileInput, type ClinicProfileInput, type HistoryQuery, type PatientHistoryQuery, type PatientListQuery, type PatientProfileInput } from '../schemas/patients.js'

const profileSelect = {
  id: true, userId: true, fullName: true, email: true, phone: true, createdAt: true, updatedAt: true,
  user: { select: { fullName: true, email: true } },
} as const
type ProfileRow = Prisma.PatientProfileGetPayload<{ select: typeof profileSelect }>

function profileResponse(row: ProfileRow) {
  return {
    id: row.id,
    fullName: row.user?.fullName ?? row.fullName,
    email: row.user?.email ?? row.email,
    phone: row.phone,
    hasAccount: Boolean(row.userId),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function notFound() {
  return new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient profile not found.')
}

function paging({ page, limit }: HistoryQuery) {
  return { skip: (page - 1) * limit, take: limit }
}

export async function findPatientProfiles(filters: PatientListQuery) {
  const contains = filters.search ? { contains: filters.search, mode: 'insensitive' as const } : undefined
  const active = { retiredAt: null }
  const where: Prisma.PatientProfileWhereInput = {
    ...active,
    ...(filters.account && { userId: filters.account === 'registered' ? { not: null } : null }),
    ...(contains && {
      OR: [
        { fullName: contains }, { email: contains }, { phone: contains },
        { user: { fullName: contains } }, { user: { email: contains } },
        ...(profileId.safeParse(filters.search).success ? [{ id: filters.search }] : []),
      ],
    }),
  }
  return prisma.$transaction(async (tx) => {
    const rows = await tx.patientProfile.findMany({
      where, ...paging(filters), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { ...profileSelect, appointments: {
        where: { status: 'COMPLETED', endsAt: { lte: new Date() } },
        orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], take: 1, select: { startsAt: true },
      } },
    })
    const total = await tx.patientProfile.count({ where })
    const all = await tx.patientProfile.count({ where: active })
    const registered = await tx.patientProfile.count({ where: { ...active, userId: { not: null } } })
    return {
      items: rows.map(({ appointments, ...profile }) => ({ ...profileResponse(profile), lastCompletedVisit: appointments[0]?.startsAt ?? null })),
      total, stats: { total: all, registered, withoutAccount: all - registered }, timeZone: bookingSettings.timeZone,
    }
  }, { isolationLevel: 'RepeatableRead' })
}

export async function getPatientOverview(id: string) {
  const profile = await prisma.patientProfile.findUnique({ where: { id }, select: {
    appointments: {
      where: { status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: new Date() } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 3,
      select: { id: true, treatmentName: true, startsAt: true, status: true },
    },
    carePlans: {
      where: { status: 'ACTIVE', publishedAt: { not: null } }, take: 1,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      select: { title: true, publishedAt: true },
    },
  } })
  if (!profile) throw notFound()
  return { appointments: profile.appointments, activePlan: profile.carePlans[0] ?? null, timeZone: bookingSettings.timeZone }
}

export async function getPatientProfile(where: { id: string } | { userId: string }) {
  const profile = await prisma.patientProfile.findUnique({ where, select: profileSelect })
  if (!profile) throw notFound()
  return profileResponse(profile)
}

export function createClinicProfile(input: ClinicProfileInput, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const profile = await tx.patientProfile.create({ data: input, select: profileSelect })
    await recordProfileChange(tx, profile.id, adminId, 'CREATED', ['fullName', 'email', 'phone'])
    return profileResponse(profile)
  })
}

function recordProfileChange(tx: Prisma.TransactionClient, recordId: string, adminId: string, action: 'CREATED' | 'UPDATED', changedFields: string[]) {
  return tx.adminStatusChange.create({
    data: {
      resource: 'PATIENT_PROFILE', recordId, adminId, nextStatus: action, changedFields,
      previousStatus: action === 'CREATED' ? 'NONE' : 'EXISTING',
    },
    select: { id: true },
  })
}

export function updateAdminProfile(id: string, input: AdminProfileInput, adminId: string, sessionId: string) {
  return prisma.$transaction(async (tx) => {
    await requireStep(tx, adminId, sessionId, 'identity')
    // Serialize admin edits so audit metadata describes the version actually changed.
    await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${id}::uuid FOR UPDATE`
    const current = await tx.patientProfile.findUnique({ where: { id }, select: profileSelect })
    if (!current) throw notFound()
    if (current.userId && input.email !== undefined) {
      throw new HttpError(400, 'ACCOUNT_EMAIL_LOCKED', 'Account email changes require a separate verification flow.')
    }
    const before = profileResponse(current)
    const fields = (['fullName', 'email', 'phone'] as const).filter((field) => input[field] !== undefined && input[field] !== before[field])
    if (!fields.length) return before

    const identity = current.userId
      ? { user: { update: { fullName: input.fullName } } }
      : { fullName: input.fullName, email: input.email }
    const updated = await tx.patientProfile.update({
      where: { id },
      data: { phone: input.phone, ...identity },
      select: profileSelect,
    })
    await recordProfileChange(tx, id, adminId, 'UPDATED', fields)
    return profileResponse(updated)
  })
}

export async function updateOwnProfile(userId: string, input: PatientProfileInput) {
  const updated = await prisma.patientProfile.update({
    where: { userId },
    data: { phone: input.phone, user: { update: { fullName: input.fullName } } },
    select: profileSelect,
  })
  return profileResponse(updated)
}

export async function listProfileAppointments(profileId: string, filters: HistoryQuery, period?: PatientHistoryQuery['period'], record?: string) {
  const now = new Date()
  const closed = ['CANCELLED', 'COMPLETED'] as const
  const timeFilter: Prisma.AppointmentWhereInput = period === 'upcoming'
    ? { startsAt: { gte: now }, status: { notIn: [...closed] } }
    : period === 'past'
      ? { OR: [{ startsAt: { lt: now } }, { status: { in: [...closed] } }] }
      : {}
  const where = { patientProfileId: profileId, ...(record ? { id: record } : timeFilter) }
  const [items, total] = await prisma.$transaction([
    prisma.appointment.findMany({
      where, ...paging(filters),
      orderBy: [{ startsAt: period === 'upcoming' ? 'asc' : 'desc' }, { id: 'desc' }],
      select: { id: true, startsAt: true, endsAt: true, status: true, treatmentName: true, treatmentPriceCents: true, treatmentDuration: true },
    }),
    prisma.appointment.count({ where }),
  ])
  return { items: items.map(({ treatmentName, ...item }) => ({ ...item, treatment: { name: treatmentName } })), total, timeZone: bookingSettings.timeZone }
}
