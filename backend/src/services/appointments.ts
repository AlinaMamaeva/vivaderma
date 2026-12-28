import { hostedBooking } from '../config/environment.js'
import { enqueueAdminRequest, enqueueAppointmentNotice } from './account-email.js'
import { lockAccount } from './account-security.js'
import { enqueueSms, smsReminder } from './sms-queue.js'
import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { AppointmentInput } from '../schemas/appointments.js'
import { bookingWindow, minuteMs, scheduledSlots, type TimeRange } from './booking-schedule.js'
import { ensureClinicSchedule, lockClinicSchedule, readClinicSchedule } from './clinic-schedule.js'

async function getActiveTreatment(id: string, db: Prisma.TransactionClient = prisma) {
  const treatment = await db.treatment.findFirst({
    where: { id, isActive: true }, select: { id: true, name: true, duration: true, priceCents: true },
  })
  if (!treatment) throw new HttpError(404, 'TREATMENT_UNAVAILABLE', 'This treatment is unavailable.')
  return treatment
}

function overlaps(slot: TimeRange, occupied: TimeRange[]) {
  let first = 0
  let last = occupied.length
  while (first < last) {
    const mid = first + Math.floor((last - first) / 2)
    if (occupied[mid].startsAt < slot.endsAt) first = mid + 1
    else last = mid
  }
  return first > 0 && occupied[first - 1].endsAt > slot.startsAt
}

function advanceAllowed(slot: TimeRange, now: Date, minutes: number) {
  return slot.startsAt > now && slot.startsAt.getTime() - now.getTime() >= minutes * minuteMs
}

export async function getAvailability(treatmentId: string) {
  await ensureClinicSchedule()
  const treatment = await getActiveTreatment(treatmentId)
  return availabilityForDuration(treatment.duration)
}

export async function getRescheduleAvailability(id: string) {
  await ensureClinicSchedule()
  const appointment = await prisma.appointment.findUnique({ where: { id }, select: { status: true, treatmentDuration: true } })
  if (appointment?.status !== 'CONFIRMED') throw new HttpError(409, 'APPOINTMENT_RESCHEDULE', 'Only confirmed appointments can be rescheduled.')
  return availabilityForDuration(appointment.treatmentDuration, id)
}

async function availabilityForDuration(duration: number, excludeId?: string) {
  const settings = await readClinicSchedule()
  const now = new Date()
  const { keys, ...window } = bookingWindow(now, settings)
  const calendar = keys.map((date) => ({ date, slots: scheduledSlots(date, duration, settings) }))
  const allSlots = calendar.flatMap(({ slots }) => slots)
  const occupied = allSlots.length ? await prisma.appointment.findMany({
    where: {
      status: { not: 'CANCELLED' },
      ...(excludeId && { id: { not: excludeId } }),
      startsAt: { lt: allSlots[allSlots.length - 1].endsAt },
      endsAt: { gt: allSlots[0].startsAt },
    },
    select: { startsAt: true, endsAt: true },
    orderBy: { startsAt: 'asc' },
  }) : []

  return {
    ...window,
    days: calendar.map(({ date, slots }) => ({
      date,
      slots: slots.map((slot) => ({
        startsAt: slot.startsAt.toISOString(),
        available: advanceAllowed(slot, now, settings.minAdvanceMinutes) && !overlaps(slot, occupied),
      })),
    })),
  }
}

function slotUnavailable() {
  return new HttpError(409, 'SLOT_UNAVAILABLE', 'That time is no longer available. Please choose another time.')
}

function isOverlapViolation(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  const adapterError = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined
  return adapterError?.cause?.originalCode === '23P01'
}

export async function requestAppointment(input: AppointmentInput, patientUserId?: string) {
  await ensureClinicSchedule()
  const writeAppointment = () => prisma.$transaction(async (tx) => {
    await lockClinicSchedule(tx)
    await tx.$queryRaw`SELECT id FROM treatments WHERE id = ${input.treatmentId} FOR SHARE`
    const treatment = await getActiveTreatment(input.treatmentId, tx)
    const settings = await readClinicSchedule(tx)
    const now = new Date()
    const { firstDate, lastDate } = bookingWindow(now, settings)
    if (input.date < firstDate || input.date > lastDate) throw slotUnavailable()

    const selectedStart = Date.parse(input.startsAt)
    const slot = scheduledSlots(input.date, treatment.duration, settings).find(({ startsAt }) => startsAt.getTime() === selectedStart)
    if (!slot || !advanceAllowed(slot, now, settings.minAdvanceMinutes)) throw slotUnavailable()

    const occupied = await tx.appointment.findFirst({
      where: { status: { not: 'CANCELLED' }, startsAt: { lt: slot.endsAt }, endsAt: { gt: slot.startsAt } },
      select: { id: true },
    })
    if (occupied) throw slotUnavailable()

    if (patientUserId) await lockAccount(tx, patientUserId)
    const profile = patientUserId ? await tx.patientProfile.findUniqueOrThrow({
      where: { userId: patientUserId }, select: { id: true },
    }) : null

    const appointment = await tx.appointment.create({
      data: {
        treatmentId: treatment.id,
        treatmentName: treatment.name,
        treatmentPriceCents: treatment.priceCents,
        treatmentDuration: treatment.duration,
        patientProfileId: profile?.id,
        appointmentDate: new Date(input.date + 'T00:00:00.000Z'),
        ...slot,
        clientName: input.clientName,
        email: input.email,
        phone: input.phone,
      },
      select: { id: true, status: true, treatmentName: true, startsAt: true },
    })
    await enqueueAdminRequest(tx)
    if (hostedBooking && patientUserId) await enqueueAppointmentNotice(tx, appointment.id)
    await enqueueSms(tx, patientUserId, 'APPOINTMENT_REQUESTED', appointment.id, 'appointment-request:' + appointment.id)
    return { ...appointment, timeZone: settings.timeZone }
  })

  for (let attempt = 0; ; attempt++) {
    try {
      return await writeAppointment()
    } catch (error) {
      if (isOverlapViolation(error)) throw slotUnavailable()
      // PostgreSQL can detect a deadlock when two exclusion-index inserts race.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error
      if (attempt >= 2) throw new HttpError(503, 'BOOKING_BUSY', 'Booking is busy. Please try again.')
    }
  }
}

export async function rescheduleAppointment(id: string, date: string, startsAt: string, adminId: string) {
  await ensureClinicSchedule()
  try {
    return await prisma.$transaction(async (tx) => {
      await lockClinicSchedule(tx)
      const appointment = await tx.appointment.findUnique({ where: { id }, include: { patientProfile: { select: { userId: true } } } })
      if (!appointment || appointment.status !== 'CONFIRMED') {
        throw new HttpError(409, 'APPOINTMENT_RESCHEDULE', 'Only confirmed appointments can be rescheduled.')
      }
      const settings = await readClinicSchedule(tx)
      const now = new Date()
      const { firstDate, lastDate } = bookingWindow(now, settings)
      const slot = date >= firstDate && date <= lastDate && scheduledSlots(date, appointment.treatmentDuration, settings)
        .find((item) => +item.startsAt === Date.parse(startsAt))
      if (!slot || !advanceAllowed(slot, now, settings.minAdvanceMinutes)) throw slotUnavailable()
      if (+slot.startsAt === +appointment.startsAt) return
      const updated = await tx.appointment.updateMany({
        where: { id, status: 'CONFIRMED', startsAt: appointment.startsAt },
        data: { ...slot, appointmentDate: new Date(date + 'T00:00:00Z') },
      })
      if (!updated.count) throw slotUnavailable()
      if (!hostedBooking) await tx.smsJob.updateMany({ where: { resourceId: id, event: { in: ['APPOINTMENT_REMINDER', 'APPOINTMENT_RESCHEDULED'] }, status: 'PENDING' },
        data: { status: 'CANCELLED', failure: 'APPOINTMENT_CHANGED' } })
      const userId = appointment.patientProfile?.userId
      const change = await tx.adminStatusChange.create({ data: {
        resource: 'APPOINTMENT', recordId: id, adminId, previousStatus: 'CONFIRMED', nextStatus: 'CONFIRMED',
        changedFields: ['appointmentDate', 'startsAt', 'endsAt'],
      } })
      await enqueueAppointmentNotice(tx, id)
      await enqueueSms(tx, userId, 'APPOINTMENT_RESCHEDULED', id, 'reschedule:' + change.id)
      if (!hostedBooking) await smsReminder(tx, id, userId, slot.startsAt, change.id)
    })
  } catch (error) {
    if (isOverlapViolation(error)) throw slotUnavailable()
    throw error
  }
}
