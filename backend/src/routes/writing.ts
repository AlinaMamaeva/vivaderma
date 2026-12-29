import { rateLimit, writingWork } from '../middleware/rate-limit.js'
import { Router, json, type RequestHandler } from 'express'
import { z } from 'zod'
import { prisma } from '../config/database.js'
import { classify, scribeLines } from '../services/claude-scribe.js'
import { reserve } from '../services/writing.js'
import { limitsInput, saveLimits } from '../services/assistant-budget.js'
import { configuredSpeechProvider, voiceStatus } from '../services/voice-transcription.js'
import { recordingHandlers } from './recording.js'
import { hostedAI, assistantPreview, claudeScribe, environment } from '../config/environment.js'
import { authorize as authorizeStaff } from '../middleware/staff.js'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { assertMessagingConversation } from '../services/patient-messaging.js'
import { writingInput, writingOverview, writeSuggestion, type WritingInput } from '../services/writing.js'

async function authorize(input: Pick<WritingInput, 'context' | 'id' | 'patientId'>, userId: string) {
  const { id, context, patientId } = input
  const missing = () => new HttpError(404, 'WRITING_RESOURCE', 'This editor resource is unavailable.')
  const uuid = z.uuid()
  if (context === 'message') {
    if (!id || patientId) throw missing()
    await assertMessagingConversation({ id: userId, role: 'ADMIN' }, uuid.parse(id))
    return
  }
  if (context === 'visit' || context === 'plan') {
    if (!patientId) throw missing()
    if (!await prisma.patientProfile.count({ where: { id: patientId } })) throw missing()
    if (!id) return
    const recordId = uuid.parse(id)
    const found = context === 'visit'
      ? await prisma.visitRecord.count({ where: { id: recordId, patientProfileId: patientId, status: 'DRAFT' } })
      : await prisma.carePlan.count({ where: { id: recordId, patientProfileId: patientId, status: 'DRAFT' } })
    if (!found) throw missing()
    return
  }
  if (patientId || (context === 'contact' && !id)) throw missing()
  if (!id) return
  const found = context === 'product' ? await prisma.product.count({ where: { id: uuid.parse(id) } })
    : context === 'contact' ? await prisma.contactMessage.count({ where: { id: uuid.parse(id) } })
      : await prisma.treatment.count({ where: { id } })
  if (!found) throw missing()
}

export const writingRouter = Router()
const identity: RequestHandler = (req, res, next) => {
  if (req.get('X-Private-Identity') !== res.locals.user.id) throw new HttpError(409, 'PRIVATE_IDENTITY_CHANGED', 'Refresh your account and try again.')
  next()
}
writingRouter.use(identity)
if (hostedAI.voice) {
  writingRouter.get('/voice', (_req,res)=>{ res.json(voiceStatus()) })
  writingRouter.post('/voice',requireTrustedOrigin, rateLimit('voice'), async (_req,res,next)=>{
    configuredSpeechProvider()
    await prisma.accessEvent.create({data:{actor:res.locals.user.id,action:'VOICE_REQUEST',resource:'staff',outcome:'AUTHORIZED'}})
    next()
  }, ...recordingHandlers(async (_req,res)=>{ await authorizeStaff(res,'owner','VOICE_RESULT','staff') }))
}
writingRouter.get('/', async (_req, res) => { res.json(await writingOverview()) })
writingRouter.patch('/settings', requireTrustedOrigin, json({ limit: '1kb' }), async (req, res) => {
  if (hostedAI.text || hostedAI.voice) {
    await saveLimits(limitsInput.parse(req.body),res.locals.user.id)
    res.json(await writingOverview())
    return
  }
  const { dailyLimit } = z.strictObject({ dailyLimit: z.number().int().min(1).max(environment.WRITING_DAILY_LIMIT) }).parse(req.body)
  await prisma.$transaction(async (tx) => {
    await tx.writingSettings.upsert({ where: { id: 'clinic' }, create: { dailyLimit }, update: { dailyLimit } })
    await tx.adminStatusChange.create({ data: {
      resource: 'WRITING_SETTINGS', adminId: res.locals.user.id, recordId: '00000000-0000-4000-8000-000000000002',
      previousStatus: 'SETTINGS', nextStatus: 'UPDATED', changedFields: ['dailyLimit'],
    } })
  })
  res.json(await writingOverview())
})
// Authorize the destination, never the note body. Scribe parsing stays on device.
if (assistantPreview || claudeScribe) writingRouter.post('/scribe', requireTrustedOrigin, rateLimit('writing'), json({ limit: '1kb' }), async (req, res) => {
  const scope = writingInput.pick({ context: true, id: true, patientId: true }).parse(req.body)
  if (!['visit', 'plan', 'message'].includes(scope.context)) throw new HttpError(400, 'WRITING_RESOURCE', 'Invalid destination.')
  await authorize(scope, res.locals.user.id)
  await prisma.accessEvent.create({ data: { actor: res.locals.user.id, action: 'SCRIBE_REVIEW',
    resource: scope.context, target: scope.patientId ?? scope.id, outcome: 'AUTHORIZED' } })
  res.sendStatus(204)
})
if (claudeScribe) writingRouter.post('/classify', requireTrustedOrigin, rateLimit('writing'), json({ limit: '12kb' }), writingWork(async (req, res) => {
  const { lines, ...scope } = writingInput.pick({ id: true, patientId: true }).extend({
    context: z.enum(['visit', 'plan']), lines: scribeLines,
  }).strict().parse(req.body)
  const actor = res.locals.user.id
  await authorize(scope, actor)
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const where = await reserve('scribe')
  await prisma.accessEvent.create({ data: { actor, action: 'SCRIBE_REQUEST',
    resource: scope.context, target: scope.patientId, outcome: 'AUTHORIZED' } })
  let labels
  try {
    if (res.destroyed) return
    labels = await classify(scope.context, lines, environment.ANTHROPIC_API_KEY!,
      AbortSignal.any([controller.signal, AbortSignal.timeout(environment.WRITING_TIMEOUT_MS)]))
  } catch {
    await prisma.writingUsage.update({ where, data: { failed: { increment: 1 }, lastError: 'SCRIBE_FAILED' } })
    throw new HttpError(502, 'SCRIBE_FAILED', 'Could not classify safely. Label the lines manually.')
  }
  await authorize(scope, actor)
  if (!res.destroyed) res.json({ labels })
}))
writingRouter.post('/suggestions', requireTrustedOrigin, rateLimit('writing'), json({ limit: '32kb' }), writingWork(async (req, res) => {
  const input = writingInput.parse(req.body)
  if (hostedAI.text && (!['product','treatment'].includes(input.context) || input.patientId || input.action==='draft'))
    throw new HttpError(403,'STAFF_TEXT_ONLY','Only non-client catalogue text is allowed.')
  await authorize(input, res.locals.user.id)
  if (environment.WRITING_PROVIDER === 'claude') {
    await prisma.accessEvent.create({ data: { actor: res.locals.user.id, action: 'WRITING_REQUEST',
      resource: input.context, target: input.patientId ?? (input.context === 'message' ? input.id : undefined),
      outcome: 'AUTHORIZED' } })
  }
  const cancellation = new AbortController()
  const cancel = () => cancellation.abort()
  res.once('close', cancel)
  if (res.destroyed) cancel()
  try {
    const result = await writeSuggestion(input, cancellation.signal)
    if (!res.destroyed) {
      await authorize(input, res.locals.user.id)
      if (!res.destroyed) res.json(result)
    }
  } catch (error) {
    if (!cancellation.signal.aborted) throw error
  } finally {
    res.off('close', cancel)
  }
}))
