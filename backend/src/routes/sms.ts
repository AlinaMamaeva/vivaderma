import { rateLimit } from '../middleware/rate-limit.js'
import { Router, json, urlencoded, type RequestHandler } from 'express'
import twilio from 'twilio'
import { z } from 'zod'
import { environment as env } from '../config/environment.js'
import { prisma } from '../config/database.js'
import { SmsCategory, SmsEvent, SmsStatus } from '../generated/prisma/client.js'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { checkPhoneVerification, inboundSms, smsPreferences, startPhoneVerification, updateSmsPreferences } from '../services/sms-preferences.js'
import { enqueueSms, smsDeliveryCallback, smsDomainAllows, smsSettings } from '../services/sms-queue.js'
import { smsEvents, smsText } from '../services/sms-content.js'
import { approvedTwilioConfiguration, httpsBase, smsMode } from '../services/sms-provider.js'

const uuid = z.uuid()
const e164 = z.string().regex(/^\+[1-9]\d{7,14}$/)
const categories = z.array(z.enum(SmsCategory)).max(3).transform((values) => [...new Set(values)])
const events = z.array(z.enum(SmsEvent)).max(12).transform((values) => [...new Set(values)])
const preferencesInput = z.strictObject({
  phone: z.string().trim().max(32).regex(/^\+[\d .()-]+$/).transform((value) => value.replace(/[ .()-]/g, '')).pipe(e164),
  optIn: z.boolean(), categories, language: z.enum(['en', 'ru']),
}).refine(({ optIn, categories }) => !optIn || categories.length > 0)
const settingsInput = z.strictObject({
  reminders: z.boolean(), reminderHours: z.number().int().min(1).max(168),
  quietStart: z.number().int().min(0).max(23), quietEnd: z.number().int().min(0).max(23),
  enabledEvents: events, shortTemplates: events,
})
const identity: RequestHandler = (req, res, next) => {
  if (req.get('X-Private-Identity') !== res.locals.user.id) throw new HttpError(409, 'PRIVATE_IDENTITY_CHANGED', 'Refresh your account and try again.')
  next()
}
const changes = [requireTrustedOrigin, json({ limit: '4kb' })]
export const patientSmsRouter = Router()
patientSmsRouter.use(identity)
patientSmsRouter.get('/', async (_req, res) => { res.json(await smsPreferences(res.locals.user.id)) })
patientSmsRouter.put('/', ...changes, rateLimit('smsChange'), async (req, res) => {
  res.json(await updateSmsPreferences(res.locals.user.id, preferencesInput.parse(req.body)))
})
patientSmsRouter.post('/verification', ...changes, rateLimit('smsRequest'), async (_req, res) => {
  await startPhoneVerification(res.locals.user.id)
  res.sendStatus(204)
})
patientSmsRouter.post('/verification/check', ...changes, rateLimit('smsCheck'), async (req, res) => {
  const { code } = z.strictObject({ code: z.string().regex(/^\d{6}$/) }).parse(req.body)
  res.json(await checkPhoneVerification(res.locals.user.id, code))
})

export const adminSmsRouter = Router()
adminSmsRouter.use(identity)
adminSmsRouter.get('/', async (req, res) => {
  const filters = z.strictObject({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    status: z.enum(SmsStatus).optional(), event: z.enum(SmsEvent).optional(),
    search: z.string().trim().regex(/^\d{1,4}$/).optional(),
  }).parse(req.query)
  const where = { status: filters.status, event: filters.event,
    phoneSuffix: filters.search ? { endsWith: filters.search } : undefined }
  const result = await prisma.$transaction(async (tx) => {
    const items = await tx.smsJob.findMany({ where, skip: (filters.page - 1) * 10, take: 10,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: {
        id: true, event: true, phoneSuffix: true, createdAt: true, dueAt: true, status: true,
        submittedAt: true, deliveredAt: true, failure: true, attempts: true,
      } })
    const total = await tx.smsJob.count({ where })
    const counts = await tx.smsJob.groupBy({ by: ['status'], _count: { _all: true } })
    const count = (status: SmsStatus) => counts.find((item) => item.status === status)?._count._all ?? 0
    return { items, total, stats: {
      submitted: await tx.smsJob.count({ where: { submittedAt: { not: null } } }),
      delivered: count('DELIVERED'), failed: count('FAILED') + count('UNDELIVERED'),
      pending: count('PENDING') + count('PROCESSING'),
    } }
  })
  res.json({ ...result, provider: smsMode() })
})
adminSmsRouter.get('/settings', async (_req, res) => { res.json(await smsSettings()) })
adminSmsRouter.put('/settings', ...changes, async (req, res) => {
  const settings = settingsInput.parse(req.body)
  res.json(await prisma.$transaction(async (tx) => {
    const updated = await tx.smsSettings.upsert({ where: { id: 'clinic' }, create: settings, update: settings })
    await tx.adminStatusChange.create({ data: {
      resource: 'SMS_SETTINGS', adminId: res.locals.user.id, recordId: '00000000-0000-4000-8000-000000000001',
      previousStatus: 'SETTINGS', nextStatus: 'UPDATED', changedFields: Object.keys(settings),
    } })
    if (settings.reminders && settings.enabledEvents.includes('APPOINTMENT_REMINDER')) {
      await tx.$executeRaw`
        UPDATE sms_jobs SET due_at = GREATEST(NOW(), a.starts_at - (${settings.reminderHours}::int * INTERVAL '1 hour'))
        FROM appointments a WHERE sms_jobs.resource_id = a.id AND sms_jobs.event = 'APPOINTMENT_REMINDER' AND sms_jobs.status = 'PENDING'`
    } else {
      await tx.smsJob.updateMany({ where: { event: 'APPOINTMENT_REMINDER', status: 'PENDING' }, data: { status: 'CANCELLED', failure: 'SETTING_DISABLED' } })
    }
    return updated
  }))
})
const manualNoticeKey = (userId: string) => 'manual:' + userId + ':' + new Date().toISOString().slice(0, 10)

adminSmsRouter.get('/preview/:patientId', async (req, res) => {
  const patientId = uuid.parse(req.params.patientId)
  const patient = await prisma.patientProfile.findFirst({
    where: { id: patientId, retiredAt: null },
    select: { user: { select: { id: true, role: true, smsPreference: true } } },
  })
  if (!patient) throw new HttpError(404, 'PATIENT_UNAVAILABLE', 'This patient is unavailable.')

  const user = patient.user?.role === 'PATIENT' ? patient.user : null
  const pref = user?.smsPreference
  const mode = smsMode()
  const [settings, suppression, existing] = await Promise.all([
    smsSettings(),
    pref && prisma.smsSuppression.findUnique({ where: { phone: pref.phone }, select: { optedOut: true } }),
    user && prisma.smsJob.findUnique({ where: { eventKey: manualNoticeKey(user.id) }, select: { id: true } }),
  ])
  const verified = mode !== 'disabled' && pref?.verifiedMode === mode
  const consent = !!pref?.consentAt && pref.categories.includes(smsEvents.ACCOUNT_NOTICE[0]) && !suppression?.optedOut
  const enabled = settings.enabledEvents.includes('ACCOUNT_NOTICE')
  res.set('Cache-Control', 'private, no-store').json({
    linked: !!user, verified, consent, suppressed: !!suppression?.optedOut, enabled, provider: mode,
    alreadyQueued: !!existing, eligible: !!user && verified && consent && enabled && !existing,
    message: pref ? smsText('ACCOUNT_NOTICE', pref.language, settings.shortTemplates.includes('ACCOUNT_NOTICE')) : null,
  })
})

adminSmsRouter.post('/trigger', ...changes, rateLimit('smsAdmin'), async (req, res) => {
  const { patientId } = z.strictObject({ patientId: uuid }).parse(req.body)
  await prisma.$transaction(async (tx) => {
    const patient = await tx.patientProfile.findFirst({ where: { id: patientId, user: { role: 'PATIENT' } }, select: { userId: true } })
    const userId = patient?.userId
    if (!userId || !await enqueueSms(tx, userId, 'ACCOUNT_NOTICE', userId, manualNoticeKey(userId))) {
      throw new HttpError(409, 'SMS_INELIGIBLE', 'SMS is unavailable for this patient or a notice was already queued today.')
    }
    await tx.adminStatusChange.create({ data: { resource: 'SMS_NOTIFICATION', recordId: patientId, adminId: res.locals.user.id,
      previousStatus: 'MANUAL', nextStatus: 'PENDING' } })
  })
  res.sendStatus(204)
})
adminSmsRouter.post('/:id/retry', ...changes, rateLimit('smsAdmin'), async (req, res) => {
  const id = uuid.parse(req.params.id)
  await prisma.$transaction(async (tx) => {
    if (smsMode() === 'disabled') throw new HttpError(503, 'SMS_DISABLED', 'SMS is unavailable.')
    const job = await tx.smsJob.findUnique({ where: { id }, include: { user: { select: { smsPreference: true } } } })
    const pref = job?.user.smsPreference
    const blocked = pref && await tx.smsSuppression.findUnique({ where: { phone: pref.phone } })
    const settings = await smsSettings(tx)
    if (!job || job.mode !== smsMode() || !pref?.consentAt || +pref.consentAt !== +job.consentAt || pref.verifiedMode !== smsMode() || blocked?.optedOut ||
      !pref.categories.includes(smsEvents[job.event][0]) || !settings.enabledEvents.includes(job.event) ||
      (job.event === 'APPOINTMENT_REMINDER' && !settings.reminders) || !await smsDomainAllows(tx, job)) throw new HttpError(409, 'SMS_INELIGIBLE', 'This delivery is not eligible for retry.')
    const result = await tx.smsJob.updateMany({ where: { id, status: 'FAILED', failure: 'RATE_LIMIT', attempts: { lt: 5 } },
      data: { status: 'PENDING', dueAt: new Date() } })
    if (!result.count) throw new HttpError(409, 'SMS_RETRY_INELIGIBLE', 'This delivery is not eligible for retry.')
    await tx.adminStatusChange.create({ data: { resource: 'SMS_NOTIFICATION', recordId: id, adminId: res.locals.user.id,
      previousStatus: 'FAILED', nextStatus: 'PENDING' } })
  })
  res.sendStatus(204)
})


const providerStatus: Record<string, SmsStatus> = {
  accepted: 'SUBMITTED', queued: 'SUBMITTED', sending: 'SUBMITTED', sent: 'SUBMITTED',
  delivered: 'DELIVERED', failed: 'FAILED', undelivered: 'UNDELIVERED',
}
const sidPattern = /^SM[\da-fA-F]{32}$/
const signed: RequestHandler = (req, _res, next) => {
  const base = httpsBase(env.SMS_WEBHOOK_BASE_URL)
  const signature = req.get('X-Twilio-Signature')
  const validMode = approvedTwilioConfiguration() || (process.env.NODE_ENV === 'test' && smsMode() === 'mock')
  if (!validMode || !base || !env.SMS_TWILIO_AUTH_TOKEN || !signature ||
    !req.is('application/x-www-form-urlencoded') || !req.body || req.body.AccountSid !== env.SMS_TWILIO_ACCOUNT_SID ||
    !twilio.validateRequest(env.SMS_TWILIO_AUTH_TOKEN, signature, base + req.originalUrl, req.body)) {
    throw new HttpError(403, 'SMS_SIGNATURE', 'SMS webhook could not be verified.')
  }
  next()
}
export const smsWebhookRouter = Router()
smsWebhookRouter.use(urlencoded({ extended: false, limit: '16kb', parameterLimit: 64 }), signed)
smsWebhookRouter.post('/status/:attemptId', async (req, res) => {
  const id = uuid.parse(req.params.attemptId)
  const { MessageSid, MessageStatus, ErrorCode, To } = z.object({
    MessageSid: z.string().regex(sidPattern), MessageStatus: z.string().max(32),
    ErrorCode: z.string().max(10).optional(), To: z.string().max(40).optional(),
  }).parse(req.body)
  const status = Object.hasOwn(providerStatus, MessageStatus) ? providerStatus[MessageStatus] : undefined
  const destination = e164.safeParse(To)
  if (status) await smsDeliveryCallback(id, MessageSid, status, ErrorCode === '21610' && destination.success ? destination.data : undefined)
  res.sendStatus(204)
})
smsWebhookRouter.post('/inbound', async (req, res) => {
  const { MessageSid, From, OptOutType } = z.object({
    MessageSid: z.string().regex(sidPattern), From: e164,
    OptOutType: z.enum(['STOP', 'START', 'HELP']).optional(),
  }).parse(req.body)
  if (OptOutType) await inboundSms(MessageSid, From, OptOutType)
  res.type('text/xml').send('<Response/>')
})
