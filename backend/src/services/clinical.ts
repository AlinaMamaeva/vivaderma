import { prisma } from '../config/database.js'
import { notifyPatient } from './in-app-notifications.js'
import { bookingSettings } from '../config/booking.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { PlanInput, VisitInput } from '../schemas/clinical.js'

const visitFields = {
  id: true, visitDate: true, reason: true, skinAssessment: true, treatment: true, progress: true,
  recommendations: true, followUpDate: true, supersedesId: true, updatedAt: true, publishedAt: true,
} as const
const adminVisitFields = {
  ...visitFields, appointmentId: true, status: true, createdAt: true,
  privateNote: { select: { content: true } }, revision: { select: { id: true, status: true } },
} as const
const planFields = {
  id: true, title: true, instructions: true, precautions: true, status: true, updatedAt: true, publishedAt: true,
  steps: {
    orderBy: { position: 'asc' },
    select: { id: true, routine: true, product: true, instructions: true, amount: true, frequency: true, weekdays: true, repeatEveryDays: true, position: true },
  },
} satisfies Prisma.CarePlanSelect
const adminPlanFields = { ...planFields, visitRecordId: true, createdAt: true } as const

function missing() {
  return new HttpError(404, 'CLINICAL_RECORD_NOT_FOUND', 'Record not found.')
}

function immutable() {
  return new HttpError(409, 'RECORD_IMMUTABLE', 'Only drafts can be edited or published.')
}

async function lockPatient(tx: Prisma.TransactionClient, id: string) {
  const result = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM patient_profiles WHERE id = ${id}::uuid FOR UPDATE`
  if (!result.length) throw missing()
}

function audit(tx: Prisma.TransactionClient, resource: 'VISIT_RECORD' | 'CARE_PLAN', recordId: string, adminId: string, previousStatus: string, nextStatus: string) {
  return tx.adminStatusChange.create({ data: { resource, recordId, adminId, previousStatus, nextStatus }, select: { id: true } })
}

function databaseDate(value: string) {
  return new Date(value + 'T00:00:00.000Z')
}

export async function adminVisits(patientProfileId: string) {
  const [items, appointments] = await prisma.$transaction([
    prisma.visitRecord.findMany({
      where: { patientProfileId }, select: adminVisitFields, orderBy: [{ visitDate: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.appointment.findMany({
      where: { patientProfileId }, select: { id: true, startsAt: true, treatmentName: true },
      orderBy: { startsAt: 'desc' },
    }),
  ])
  return { items, appointments: appointments.map(({ treatmentName, ...item }) => ({ ...item, treatment: { name: treatmentName } })), timeZone: bookingSettings.timeZone }
}

export function saveVisit(patientProfileId: string, adminId: string, input: VisitInput, id?: string) {
  return prisma.$transaction(async (tx) => {
    await lockPatient(tx, patientProfileId)
    if (id) {
      const draft = await tx.visitRecord.findFirst({ where: { id, patientProfileId }, select: { status: true } })
      if (!draft) throw missing()
      if (draft.status !== 'DRAFT') throw immutable()
    }

    const { privateNote, visitDate, followUpDate, ...fields } = input
    if (fields.appointmentId && !await tx.appointment.findFirst({
      where: { id: fields.appointmentId, patientProfileId }, select: { id: true },
    })) throw new HttpError(400, 'INVALID_APPOINTMENT', 'Choose an appointment belonging to this patient.')

    const data = { ...fields, visitDate: databaseDate(visitDate), followUpDate: followUpDate ? databaseDate(followUpDate) : null }
    const visit = id
      ? await tx.visitRecord.update({ where: { id }, data, select: { id: true } })
      : await tx.visitRecord.create({ data: { ...data, patientProfileId, adminId }, select: { id: true } })
    if (privateNote) {
      await tx.privateClinicalNote.upsert({
        where: { visitRecordId: visit.id }, create: { visitRecordId: visit.id, content: privateNote },
        update: { content: privateNote },
      })
    } else {
      await tx.privateClinicalNote.deleteMany({ where: { visitRecordId: visit.id } })
    }
    await audit(tx, 'VISIT_RECORD', visit.id, adminId, id ? 'DRAFT' : 'NONE', id ? 'UPDATED' : 'CREATED')
    return visit
  })
}

export function correctVisit(patientProfileId: string, adminId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockPatient(tx, patientProfileId)
    const original = await tx.visitRecord.findFirst({
      where: { id, patientProfileId, status: 'PUBLISHED' },
      select: {
        appointmentId: true, visitDate: true, followUpDate: true, reason: true,
        skinAssessment: true, treatment: true, progress: true, recommendations: true,
        revision: { select: { id: true } },
      },
    })
    if (!original) throw missing()
    const { revision, ...data } = original
    if (revision) throw new HttpError(409, 'CORRECTION_EXISTS', 'A correction already exists for this version.')
    const draft = await tx.visitRecord.create({ data: { ...data, patientProfileId, adminId, supersedesId: id }, select: { id: true } })
    await audit(tx, 'VISIT_RECORD', draft.id, adminId, 'NONE', 'CREATED')
    return draft
  })
}

export function publishVisit(patientProfileId: string, adminId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockPatient(tx, patientProfileId)
    const visit = await tx.visitRecord.findFirst({
      where: { id, patientProfileId }, select: { status: true, reason: true, recommendations: true },
    })
    if (!visit) throw missing()
    if (visit.status !== 'DRAFT') throw immutable()
    if (!visit.reason || !visit.recommendations) {
      throw new HttpError(400, 'INCOMPLETE_VISIT', 'Add a reason for the visit and patient recommendations before publishing.')
    }
    await tx.visitRecord.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date() }, select: { id: true } })
    await audit(tx, 'VISIT_RECORD', id, adminId, 'DRAFT', 'PUBLISHED')
    await notifyPatient(tx, patientProfileId, { type: 'VISIT_PUBLISHED', eventKey: 'visit_published:' + id, resourceId: id })
  })
}

export async function adminPlans(patientProfileId: string) {
  const [items, visits] = await prisma.$transaction([
    prisma.carePlan.findMany({ where: { patientProfileId }, select: adminPlanFields, orderBy: { createdAt: 'desc' } }),
    prisma.visitRecord.findMany({
      where: { patientProfileId }, select: { id: true, visitDate: true, reason: true },
      orderBy: { visitDate: 'desc' },
    }),
  ])
  return { items, visits }
}

export function savePlan(patientProfileId: string, adminId: string, input: PlanInput, id?: string) {
  return prisma.$transaction(async (tx) => {
    await lockPatient(tx, patientProfileId)
    if (id) {
      const plan = await tx.carePlan.findFirst({ where: { id, patientProfileId }, select: { status: true } })
      if (!plan) throw missing()
      if (plan.status !== 'DRAFT') throw immutable()
    }

    const { morning, evening, ...fields } = input
    if (fields.visitRecordId && !await tx.visitRecord.findFirst({
      where: { id: fields.visitRecordId, patientProfileId }, select: { id: true },
    })) throw new HttpError(400, 'INVALID_VISIT', 'Choose a visit belonging to this patient.')

    const steps = [
      ...morning.map((step, position) => ({ ...step, position, routine: 'MORNING' as const })),
      ...evening.map((step, position) => ({ ...step, position, routine: 'EVENING' as const })),
    ]
    const plan = id
      ? await tx.carePlan.update({ where: { id }, data: { ...fields, steps: { deleteMany: {}, create: steps } }, select: { id: true } })
      : await tx.carePlan.create({ data: { ...fields, patientProfileId, adminId, steps: { create: steps } }, select: { id: true } })
    await audit(tx, 'CARE_PLAN', plan.id, adminId, id ? 'DRAFT' : 'NONE', id ? 'UPDATED' : 'CREATED')
    return plan
  })
}

export function publishPlan(patientProfileId: string, adminId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockPatient(tx, patientProfileId)
    const plan = await tx.carePlan.findFirst({
      where: { id, patientProfileId }, select: { status: true, _count: { select: { steps: true } } },
    })
    if (!plan) throw missing()
    if (plan.status !== 'DRAFT') throw immutable()
    if (!plan._count.steps) throw new HttpError(400, 'INCOMPLETE_PLAN', 'Add at least one routine step before publishing.')

    const previous = await tx.carePlan.findFirst({ where: { patientProfileId, status: 'ACTIVE' }, select: { id: true } })
    if (previous) {
      await tx.carePlan.update({ where: { id: previous.id }, data: { status: 'ARCHIVED' }, select: { id: true } })
      await audit(tx, 'CARE_PLAN', previous.id, adminId, 'ACTIVE', 'ARCHIVED')
    }
    await tx.carePlan.update({ where: { id }, data: { status: 'ACTIVE', publishedAt: new Date() }, select: { id: true } })
    await audit(tx, 'CARE_PLAN', id, adminId, 'DRAFT', 'ACTIVE')
    await notifyPatient(tx, patientProfileId, { type: 'SKINCARE_PLAN_PUBLISHED', eventKey: 'skincare_plan_published:' + id, resourceId: id })
  })
}

export function publishedVisits(userId: string) {
  return prisma.visitRecord.findMany({
    where: { patient: { userId }, status: 'PUBLISHED' },
    select: visitFields,
    orderBy: [{ visitDate: 'desc' }, { publishedAt: 'desc' }],
  })
}

export function publishedPlans(userId: string) {
  return prisma.carePlan.findMany({
    where: { patient: { userId }, status: { in: ['ACTIVE', 'ARCHIVED'] } },
    select: planFields, orderBy: { publishedAt: 'desc' },
  })
}
