import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { scheduleInput, type Schedule, type ScheduleInput } from '../schemas/schedule.js'
import { clinicDateKey, daySchedule, initialSchedule } from './booking-schedule.js'

const id = '10000000-0000-4000-8000-000000000010'

export async function clinicTimeZone(db: Prisma.TransactionClient) {
  const saved = await db.clinicSchedule.findUnique({ where: { id }, select: { timeZone: true } })
  return saved?.timeZone ?? initialSchedule.timeZone
}

export async function ensureClinicSchedule() {
  const existing = await prisma.clinicSchedule.findUnique({ where: { id }, select: { id: true } })
  if (existing) return
  await prisma.clinicSchedule.upsert({ where: { id }, create: { id, ...initialSchedule }, update: {} })
}

export async function readClinicSchedule(db: Prisma.TransactionClient = prisma): Promise<Schedule> {
  const row = await db.clinicSchedule.findUniqueOrThrow({ where: { id } })
  const { timeZone, weekly, exceptions, slotMinutes, minAdvanceMinutes, maxBookingDays } = row
  return { ...scheduleInput.parse({ weekly, exceptions, slotMinutes, minAdvanceMinutes, maxBookingDays }), timeZone }
}

export async function lockClinicSchedule(tx: Prisma.TransactionClient, exclusive = false) {
  if (exclusive) await tx.$queryRaw`SELECT id FROM clinic_schedules WHERE id = ${id}::uuid FOR UPDATE`
  else await tx.$queryRaw`SELECT id FROM clinic_schedules WHERE id = ${id}::uuid FOR SHARE`
}

async function scheduleConflicts(tx: Prisma.TransactionClient, settings: Schedule) {
  const appointments = await tx.appointment.findMany({
    where: { endsAt: { gt: new Date() }, status: { in: ['PENDING', 'CONFIRMED'] } },
    select: { id: true, startsAt: true, endsAt: true, treatmentName: true },
    orderBy: { startsAt: 'asc' },
  })
  const days = new Map<string, ReturnType<typeof daySchedule>>()
  return appointments.filter((appointment) => {
    const day = clinicDateKey(appointment.startsAt, settings.timeZone)
    const schedule = days.get(day) ?? daySchedule(day, settings)
    days.set(day, schedule)
    return !schedule.fits(appointment)
  })
}

export async function changeClinicSchedule(input: ScheduleInput, adminId: string, save: boolean) {
  await ensureClinicSchedule()
  return prisma.$transaction(async (tx) => {
    if (save) await lockClinicSchedule(tx, true)
    const current = await readClinicSchedule(tx)
    const settings = { ...input, timeZone: current.timeZone }
    const conflicts = await scheduleConflicts(tx, settings)
    if (save) {
      await tx.clinicSchedule.update({ where: { id }, data: input })
      await tx.adminStatusChange.create({
        data: { resource: 'CLINIC_SCHEDULE', recordId: id, adminId, previousStatus: 'EXISTING', nextStatus: 'UPDATED', changedFields: Object.keys(input) },
      })
    }
    return { settings, conflicts }
  })
}
