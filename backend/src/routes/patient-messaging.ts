import { rateLimit, authenticatedLimit } from '../middleware/rate-limit.js'
import { assistantPreview, environment } from '../config/environment.js'
import { gate } from '../middleware/staff.js'
import { Router, json, type RequestHandler } from 'express'
import { requireAuth, requireTrustedOrigin } from '../middleware/auth.js'
import { limitRecordingWork, readRecording } from '../middleware/voice-upload.js'
import { configuredSpeechProvider, transcribeVoice, voiceInput, voiceStatus } from '../services/voice-transcription.js'
import { assertMessagingConversation } from '../services/patient-messaging.js'
import { HttpError } from '../middleware/errors.js'
import { conversationSearch, markReadInput, messageHistory, messageUuid, messagingCodeInput, messagingSearch, notificationPage, sendMessageInput } from '../schemas/messaging.js'
import { adminMessagingEligibility, issueMessagingChallenge, listConversations, listMessagingPatients, markConversationRead, ownMessaging, readConversation, sendMessage, startConversation, verifyMessagingAccount } from '../services/patient-messaging.js'
import { listNotifications, markNotificationsRead } from '../services/in-app-notifications.js'

export const adminMessagingRouter = Router()
export const accountMessagingRouter = Router()
export const inAppNotificationsRouter = Router()

const identity: RequestHandler = (req, res, next) => {
  const expected = req.get('X-Private-Identity')
  if (expected && expected !== res.locals.user.id) throw new HttpError(409, 'PRIVATE_IDENTITY_CHANGED', 'The active account changed. Refresh and try again.')
  next()
}
const write = [requireTrustedOrigin, rateLimit('messageWrite'), json({ limit: '32kb' })]
const verificationLimit = rateLimit('messageVerify')

adminMessagingRouter.use(identity)
accountMessagingRouter.use(identity)
inAppNotificationsRouter.use(requireAuth, authenticatedLimit, gate, identity)

adminMessagingRouter.get('/patients', async (req, res) => {
  const { page, limit, search } = messagingSearch.parse(req.query)
  res.json(await listMessagingPatients(page, limit, search))
})
adminMessagingRouter.get('/patients/:patientId', async (req, res) => {
  res.json(await adminMessagingEligibility(messageUuid.parse(req.params.patientId)))
})
adminMessagingRouter.post('/patients/:patientId/verify', ...write, verificationLimit, async (req, res) => {
  const { code } = messagingCodeInput.parse(req.body)
  res.json(await verifyMessagingAccount(messageUuid.parse(req.params.patientId), res.locals.user.id, code, res.locals.sessionId))
})
adminMessagingRouter.post('/patients/:patientId/conversation', ...write, async (req, res) => {
  res.status(201).json(await startConversation(messageUuid.parse(req.params.patientId), res.locals.user.id))
})
adminMessagingRouter.get('/conversations', async (req, res) => {
  const { page, limit, search, filter } = conversationSearch.parse(req.query)
  res.json(await listConversations(res.locals.user, page, limit, search, filter === 'unread'))
})

accountMessagingRouter.get('/conversation', async (_req, res) => {
  res.json(await ownMessaging(res.locals.user.id))
})
accountMessagingRouter.post('/verify-code', ...write, verificationLimit, async (_req, res) => {
  res.status(201).json(await issueMessagingChallenge(res.locals.user.id))
})

if (assistantPreview || environment.VOICE_PROVIDER === 'openai') adminMessagingRouter.use('/conversations/:id/voice', (req, res, next) => {
  if (req.get('X-Private-Identity') !== res.locals.user.id) throw new HttpError(409, 'PRIVATE_IDENTITY_CHANGED', 'Refresh your account.')
  next()
})
adminMessagingRouter.get('/conversations/:id/voice', async (req, res) => {
  await assertMessagingConversation(res.locals.user, messageUuid.parse(req.params.id))
  res.json(voiceStatus())
})

adminMessagingRouter.post('/conversations/:id/voice', requireTrustedOrigin, rateLimit('voice'),
  async (req, res, next) => {
    await assertMessagingConversation(res.locals.user, messageUuid.parse(req.params.id))
    configuredSpeechProvider()
    next()
  },
  limitRecordingWork,
  (req, res, next) => {
    // Multer only buffers in memory. Release the slot even if multipart parsing fails.
    const close = () => res.locals.releaseRecordingSlot()
    res.once('close', close)
    readRecording(req, res, (error?: unknown) => {
      if (error || res.destroyed) {
        req.file?.buffer.fill(0)
        close()
        if (error) next(error)
      } else {
        res.off('close', close)
        next()
      }
    })
  },
  async (req, res) => {
    const cancellation = new AbortController()
    const abort = () => cancellation.abort()
    res.once('close', abort)
    if (res.destroyed) abort()
    try {
      if (!req.file) throw new HttpError(400, 'VOICE_REQUIRED', 'Select a recording to transcribe.')
      const { language } = voiceInput.parse(req.body)
      const result = await transcribeVoice(req.file.buffer, req.file.mimetype, language, cancellation.signal)
      if (assistantPreview || environment.VOICE_PROVIDER === 'openai') await assertMessagingConversation(res.locals.user, messageUuid.parse(req.params.id))
      if (!res.destroyed) res.json(result)
    } catch (error) {
      if (!cancellation.signal.aborted) throw error
    } finally {
      res.off('close', abort)
      req.file?.buffer.fill(0)
      res.locals.releaseRecordingSlot()
    }
  },
)

for (const router of [adminMessagingRouter, accountMessagingRouter]) {
  router.get('/conversations/:id', async (req, res) => {
    const { before, limit } = messageHistory.parse(req.query)
    res.json(await readConversation(res.locals.user, messageUuid.parse(req.params.id), limit, before))
  })
  router.post('/conversations/:id/messages', ...write, async (req, res) => {
    res.status(201).json(await sendMessage(res.locals.user, messageUuid.parse(req.params.id), sendMessageInput.parse(req.body)))
  })
  router.post('/conversations/:id/read', ...write, async (req, res) => {
    const input = markReadInput.parse(req.body)
    await markConversationRead(res.locals.user, messageUuid.parse(req.params.id), input)
    res.sendStatus(204)
  })
}

inAppNotificationsRouter.get('/', async (req, res) => {
  const { page, limit, filter } = notificationPage.parse(req.query)
  res.json(await listNotifications(res.locals.user, page, limit, filter))
})
inAppNotificationsRouter.post('/read-all', ...write, async (_req, res) => {
  await markNotificationsRead(res.locals.user.id)
  res.sendStatus(204)
})
inAppNotificationsRouter.post('/:id/read', ...write, async (req, res) => {
  await markNotificationsRead(res.locals.user.id, messageUuid.parse(req.params.id))
  res.sendStatus(204)
})
