import { rateLimit, writingWork } from '../middleware/rate-limit.js'
import { Router, json, type RequestHandler } from 'express'
import { z } from 'zod'
import { prisma } from '../config/database.js'
import { assistantPreview, environment } from '../config/environment.js'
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
writingRouter.get('/', async (_req, res) => { res.json(await writingOverview()) })
writingRouter.patch('/settings', requireTrustedOrigin, json({ limit: '1kb' }), async (req, res) => {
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
if (assistantPreview) writingRouter.post('/scribe', requireTrustedOrigin, rateLimit('writing'), json({ limit: '1kb' }), async (req, res) => {
  const scope = writingInput.pick({ context: true, id: true, patientId: true }).parse(req.body)
  if (!['visit', 'plan', 'message'].includes(scope.context)) throw new HttpError(400, 'WRITING_RESOURCE', 'Invalid destination.')
  await authorize(scope, res.locals.user.id)
  await prisma.accessEvent.create({ data: { actor: res.locals.user.id, action: 'SCRIBE_REVIEW',
    resource: scope.context, target: scope.patientId ?? scope.id, outcome: 'AUTHORIZED' } })
  res.sendStatus(204)
})
writingRouter.post('/suggestions', requireTrustedOrigin, rateLimit('writing'), json({ limit: '32kb' }), writingWork(async (req, res) => {
  const input = writingInput.parse(req.body)
  await authorize(input, res.locals.user.id)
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
