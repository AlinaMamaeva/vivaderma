import { diagnostic } from '../logging.js'
import { prisma } from '../config/database.js'
import type { Prisma, SmsEvent, SmsJob, SmsStatus } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { ensureClinicSchedule, readClinicSchedule } from './clinic-schedule.js'
import { smsEvents, smsText } from './sms-content.js'
import { lockSmsPhone, suppressPhone } from './sms-preferences.js'
import { optedOutByProvider, providerStatus, smsMode, smsProvider } from './sms-provider.js'

export const smsDefaults = { id: 'clinic', reminders: false, reminderHours: 24, quietStart: 21, quietEnd: 8,
  enabledEvents: [] as SmsEvent[], shortTemplates: [] as SmsEvent[] }
export async function smsSettings(db: Pick<Prisma.TransactionClient, 'smsSettings'> = prisma) {
  return await db.smsSettings.findUnique({ where: { id: 'clinic' } }) ?? smsDefaults
}

export async function enqueueSms(tx: Prisma.TransactionClient, userId: string | null | undefined, event: SmsEvent,
  resourceId: string, eventKey: string, dueAt = new Date()) {
  if (!userId || smsMode() === 'disabled') return 0
  const settings = await smsSettings(tx)
  if (!settings.enabledEvents.includes(event) || (event === 'APPOINTMENT_REMINDER' && !settings.reminders)) return 0
  const pref = await tx.smsPreference.findUnique({ where: { userId } })
  if (!pref?.consentAt || pref.verifiedMode !== smsMode() || !pref.categories.includes(smsEvents[event][0])) return 0
  if ((await tx.smsSuppression.findUnique({ where: { phone: pref.phone } }))?.optedOut) return 0
  return (await tx.smsJob.createMany({ data: [{
    userId, event, resourceId, eventKey, mode: smsMode(), phoneSuffix: pref.phone.slice(-4), consentAt: pref.consentAt, dueAt,
  }], skipDuplicates: true })).count
}

export async function smsReminder(tx: Prisma.TransactionClient, id: string, userId: string | null | undefined, startsAt: Date, revision = 'initial') {
  const config = await smsSettings(tx)
  await enqueueSms(tx, userId, 'APPOINTMENT_REMINDER', id, 'reminder:' + id + ':' + startsAt.toISOString() + ':' + revision,
    new Date(Math.max(Date.now(), +startsAt - config.reminderHours * 3600000)))
}

export function nextSmsWindow(now: Date, timeZone: string, start: number, end: number) {
  if (start === end) return now
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' })
  const quiet = (time: Date) => {
    const localHour = Number(hour.format(time))
    return start < end ? localHour >= start && localHour < end : localHour >= start || localHour < end
  }
  if (!quiet(now)) return now
  // Walk UTC minute boundaries and evaluate clinic wall time. Handles skipped and repeated hours.
  let time = Math.floor(+now / 60000) * 60000 + 60000
  while (quiet(new Date(time))) time += 60000
  return new Date(time)
}

export async function smsDomainAllows(tx: Prisma.TransactionClient, job: SmsJob) {
  if (job.event.startsWith('APPOINTMENT_')) {
    const appointment = await tx.appointment.findFirst({ where: { id: job.resourceId, patientProfile: { userId: job.userId } },
      select: { status: true, startsAt: true } })
    if (!appointment) return false
    if (job.event === 'APPOINTMENT_REQUESTED') return appointment.status === 'PENDING' && +appointment.startsAt > Date.now()
    if (job.event === 'APPOINTMENT_CANCELLED') return appointment.status === 'CANCELLED'
    if (appointment.status !== 'CONFIRMED' || +appointment.startsAt <= Date.now()) return false
    return job.event !== 'APPOINTMENT_REMINDER' || job.eventKey.startsWith('reminder:' + job.resourceId + ':' + appointment.startsAt.toISOString() + ':')
  }
  if (job.event.startsWith('ORDER_')) {
    const order = await tx.order.findFirst({ where: { id: job.resourceId, userId: job.userId, paymentStatus: 'PAID' } })
    if (!order || ['CANCELLED', 'EXPIRED'].includes(order.status)) return false
    if (job.event === 'ORDER_SHIPPED') return order.method === 'SHIPPING' && ['SHIPPED', 'COMPLETED'].includes(order.status)
    if (job.event === 'ORDER_PICKUP') return order.method === 'PICKUP' && ['READY_FOR_PICKUP', 'COMPLETED'].includes(order.status)
    return true
  }
  if (job.event === 'PATIENT_MESSAGE') return !!await tx.conversation.findFirst({ where: {
    id: job.resourceId, patientUserId: job.userId, patient: { userId: job.userId,
      messagingVerification: { linkedUserId: job.userId, verifiedAt: { not: null } } },
  }, select: { id: true } })
  if (job.event === 'VISIT_PUBLISHED') return !!await tx.visitRecord.findFirst({
    where: { id: job.resourceId, status: 'PUBLISHED', patientProfile: { userId: job.userId } }, select: { id: true },
  })
  if (job.event === 'SKINCARE_PLAN_PUBLISHED') return !!await tx.carePlan.findFirst({
    where: { id: job.resourceId, publishedAt: { not: null }, patientProfile: { userId: job.userId } }, select: { id: true },
  })
  return job.resourceId === job.userId
}

const maxAutomaticAttempts = 3
export async function processSmsQueue(limit = 10, send = smsProvider) {
  if (smsMode() === 'disabled') return
  await ensureClinicSchedule()
  const stale = new Date(Date.now() - 120_000)
  const abandoned = await prisma.smsJob.updateMany({ where: { status: 'PROCESSING', claimedAt: { lt: stale } },
    data: { status: 'FAILED', failure: 'AMBIGUOUS' } })
  await prisma.smsAttempt.updateMany({ where: { status: 'PROCESSING', createdAt: { lt: stale }, job: { status: 'FAILED', failure: 'AMBIGUOUS' } },
    data: { status: 'FAILED', failure: 'AMBIGUOUS' } })
  let failures = abandoned.count
  for (let i = 0; i < limit; i++) {
    const attempt = await prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM sms_jobs WHERE status = 'PENDING' AND due_at <= ${new Date()}
        ORDER BY due_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`
      if (!row) return
      const job = await tx.smsJob.update({ where: { id: row.id }, data: { status: 'PROCESSING', claimedAt: new Date() } })
      return tx.smsAttempt.upsert({ where: { jobId_number: { jobId: job.id, number: job.attempts + 1 } },
        create: { jobId: job.id, number: job.attempts + 1 }, update: {}, include: { job: true } })
    })
    if (!attempt) break
    await prisma.$transaction(async (tx) => {
      const job = attempt.job
      const original = await tx.smsPreference.findUnique({ where: { userId: job.userId } })
      if (original) await lockSmsPhone(tx, original.phone)
      await tx.$queryRaw`SELECT user_id FROM sms_preferences WHERE user_id = ${job.userId}::uuid FOR UPDATE`
      const pref = await tx.smsPreference.findUnique({ where: { userId: job.userId } })
      await tx.$queryRaw`SELECT id FROM sms_jobs WHERE id = ${job.id}::uuid FOR UPDATE`
      const current = await tx.smsJob.findUniqueOrThrow({ where: { id: job.id } })
      if (current.status !== 'PROCESSING') return
      const settings = await smsSettings(tx)
      const blocked = pref && await tx.smsSuppression.findUnique({ where: { phone: pref.phone } })
      const finish = async (status: SmsStatus, failure: string) => {
        await tx.smsAttempt.update({ where: { id: attempt.id }, data: { status, failure } })
        await tx.smsJob.update({ where: { id: job.id }, data: { status, failure } })
      }
      if (!pref?.consentAt || original?.phone !== pref.phone || +pref.consentAt !== +job.consentAt || blocked?.optedOut ||
        job.mode !== smsMode() || pref.verifiedMode !== smsMode() || !pref.categories.includes(smsEvents[job.event][0]) ||
        !settings.enabledEvents.includes(job.event) || (job.event === 'APPOINTMENT_REMINDER' && !settings.reminders) ||
        !await smsDomainAllows(tx, job)) return finish('CANCELLED', 'INELIGIBLE')

      const now = new Date()
      const schedule = await readClinicSchedule(tx)
      let due = nextSmsWindow(now, schedule.timeZone, settings.quietStart, settings.quietEnd)
      if (job.event === 'APPOINTMENT_REMINDER') {
        const appointment = await tx.appointment.findUniqueOrThrow({ where: { id: job.resourceId }, select: { startsAt: true } })
        const configuredDue = new Date(+appointment.startsAt - settings.reminderHours * 3600000)
        if (+configuredDue > +due) due = nextSmsWindow(configuredDue, schedule.timeZone, settings.quietStart, settings.quietEnd)
        if (+due >= +appointment.startsAt) return finish('CANCELLED', 'QUIET_HOURS')
      }
      if (+due > +now) {
        await tx.smsAttempt.delete({ where: { id: attempt.id } })
        await tx.smsJob.update({ where: { id: job.id }, data: { status: 'PENDING', dueAt: due } })
        return
      }

      let sid: string
      try { sid = await send().send(pref.phone, smsText(job.event, pref.language, settings.shortTemplates.includes(job.event)), attempt.id) }
      catch (error) {
        failures++
        const status = providerStatus(error)
        if (optedOutByProvider(error)) await suppressPhone(tx, pref.phone)
        const failure = status === 429 ? 'RATE_LIMIT' : typeof status === 'number' && status >= 400 && status < 500 ? 'REJECTED' : 'AMBIGUOUS'
        const retry = failure === 'RATE_LIMIT' && attempt.number < maxAutomaticAttempts
        diagnostic('provider', 'SMS_SEND_FAILED', retry ? 'warn' : 'error', { channel: 'sms', attempt: attempt.number })
        await tx.smsAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', failure } })
        await tx.smsJob.update({ where: { id: job.id }, data: { status: retry ? 'PENDING' : 'FAILED', failure,
          attempts: attempt.number, ...(retry && { dueAt: new Date(Date.now() + 60000 * 2 ** (attempt.number - 1)) }) } })
        return
      }
      // A crash after this provider call leaves a claimed attempt. Only a signed callback may resolve it.
      await tx.smsAttempt.update({ where: { id: attempt.id }, data: { sid, status: 'SUBMITTED' } })
      await tx.smsJob.update({ where: { id: job.id }, data: { status: 'SUBMITTED', attempts: attempt.number, submittedAt: new Date(), failure: null } })
    }, { timeout: 20_000 })
  }
  return { failures }
}

export async function smsDeliveryCallback(attemptId: string, sid: string, status: SmsStatus, optOutPhone?: string) {
  await prisma.$transaction(async (tx) => {
    if (optOutPhone) {
      await lockSmsPhone(tx, optOutPhone)
      await suppressPhone(tx, optOutPhone)
    }
    const match = await tx.smsAttempt.findUnique({ where: { id: attemptId }, select: { jobId: true } })
    if (!match) return
    await tx.$queryRaw`SELECT id FROM sms_jobs WHERE id = ${match.jobId}::uuid FOR UPDATE`
    const attempt = await tx.smsAttempt.findUnique({ where: { id: attemptId }, include: { job: true } })
    if (!attempt) return
    // A callback can arrive during create(). Retry after the worker persists its result.
    if (attempt.status === 'PROCESSING') throw new HttpError(503, 'SMS_CALLBACK_RETRY', 'Retry this delivery update.')
    const job = attempt.job
    if ((attempt.sid && attempt.sid !== sid) || (attempt.failure && attempt.failure !== 'AMBIGUOUS')) return
    if (!['SUBMITTED', 'FAILED', 'UNDELIVERED', 'DELIVERED'].includes(status)) return
    if (attempt.status === 'DELIVERED' || (['FAILED', 'UNDELIVERED'].includes(attempt.status) &&
      attempt.failure !== 'AMBIGUOUS' && status !== 'DELIVERED')) return
    const failure = status === 'FAILED' || status === 'UNDELIVERED' ? (optOutPhone ? 'OPTED_OUT' : 'CARRIER_FAILURE') : null
    const result = await tx.smsAttempt.updateMany({ where: { id: attempt.id, updatedAt: attempt.updatedAt }, data: { sid, status, failure } })
    if (!result.count) throw new HttpError(503, 'SMS_CALLBACK_RETRY', 'Retry this delivery update.')
    await tx.smsJob.updateMany({ where: { id: job.id, attempts: { lte: attempt.number } }, data: {
      status, failure, attempts: attempt.number, submittedAt: job.submittedAt ?? new Date(),
      ...(status === 'DELIVERED' && { deliveredAt: new Date() }),
    } })
  })
}
