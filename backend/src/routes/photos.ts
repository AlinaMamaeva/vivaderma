import { rateLimit } from '../middleware/rate-limit.js'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { prisma } from '../config/database.js'
import { diagnostic } from '../logging.js'
import { requireClinicalAccess } from '../middleware/clinical-access.js'
import { Router, type Response, type RequestHandler } from 'express'
import { getSessionToken, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { photoId, photoInput, photoSubmissionInput } from '../schemas/photos.js'
import { confirmDelivery, adminPhotoContent, listAdminPhotos, listPatientPhotos, patientPhotoContent, publishPhoto, uploadPhoto } from '../services/patient-photos.js'
import {
  addSubmissionToTimeline, adminSubmissionContent, listAdminPhotoSubmissions, listOwnPhotoSubmissions,
  markPhotoReviewed, ownSubmissionContent, submitPhoto,
} from '../services/photo-submissions.js'
import { readPhoto } from '../middleware/image-upload.js'

export const adminPhotoRouter = Router()
export const accountPhotoRouter = Router()

// Bound memory before multipart parsing, decoding and verified file downloads.
let inFlight = 0
let drained: (() => void) | undefined
function releasePhoto() {
  inFlight--
  if (!inFlight && drained) { drained(); drained = undefined }
}
// HTTP sockets can close before async private-photo work and its audit settle.
// Shutdown must keep the DB available until that actual processing finishes.
export function waitForPhotoOperations() {
  return inFlight ? new Promise<void>(resolve => { drained = resolve }) : Promise.resolve()
}
const capacity: RequestHandler = (_req, res, next) => {
  if (inFlight >= 4) return next(new HttpError(503, 'PHOTO_BUSY', 'Please try again shortly.'))
  inFlight++
  res.once('close', () => {
    res.locals.photoClosed = true
    if (!res.locals.processingPhoto) releasePhoto()
  })
  next()
}

// Closing a socket does not cancel an in-progress Sharp decode or database transaction.
function processing(handler: RequestHandler): RequestHandler {
  return async (req, res, next) => {
    if (res.closed) return
    res.locals.processingPhoto = true
    try { await handler(req, res, next) }
    finally {
      res.locals.processingPhoto = false
      if (res.locals.photoClosed) releasePhoto()
    }
  }
}

// Staff requests already pass through the H3 gate. Record patient attempts
// without body, URL, storage key or clinical metadata.
async function patientContent(res: Response, id: string, action: 'PHOTO' | 'SUBMISSION', read: () => Promise<{ bytes: Buffer; key: string }>) {
  const data = { actor: res.locals.user.id, action: 'READ_OWN_' + action, resource: 'private_image',
    target: id, correlation: String(res.getHeader('X-Request-ID') ?? randomUUID()) }
  await prisma.accessEvent.create({ data: { ...data, outcome: 'REQUESTED' } })
  let sent = false
  try {
    const { bytes, key } = await read()
    await prisma.accessEvent.create({ data: { ...data, outcome: 'AUTHORIZED' } })
    await confirmDelivery(getSessionToken(res.req.headers.cookie), id, key, action === 'SUBMISSION')
    await sendPhoto(res, bytes)
    sent = true
  } finally {
    await prisma.accessEvent.create({ data: { ...data, outcome: sent ? 'SUCCESS' : 'FAILED' } })
      .catch(() => diagnostic('api', 'INTERNAL_ERROR', 'error', { context: res }))
  }
}

async function sendPhoto(res: Response, bytes: Buffer) {
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'private, no-store')
  res.set('Cross-Origin-Resource-Policy', 'same-origin')
  res.set('Content-Length', String(bytes.length))
  res.type('image/webp')
  await pipeline(Readable.from([bytes]), res)
}

adminPhotoRouter.get('/:patientId/photos', async (req, res) => {
  res.json(await listAdminPhotos(photoId.parse(req.params.patientId)))
})
adminPhotoRouter.post('/:patientId/photos', requireTrustedOrigin, rateLimit('photoUpload'), capacity, readPhoto, processing(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'PHOTO_REQUIRED', 'Choose a photo to upload.')
  const input = photoInput.parse(req.body)
  res.status(201).json(await uploadPhoto(photoId.parse(req.params.patientId), res.locals.user.id, input, req.file.buffer))
}))
adminPhotoRouter.post('/:patientId/photos/:id/publish', requireTrustedOrigin, rateLimit('photoPublish'), async (req, res) => {
  await publishPhoto(photoId.parse(req.params.patientId), res.locals.user.id, photoId.parse(req.params.id))
  res.status(204).end()
})
adminPhotoRouter.get('/:patientId/photos/:id/content', rateLimit('photoDownload'), capacity, processing(async (req, res) => {
  const profile = photoId.parse(req.params.patientId)
  const id = photoId.parse(req.params.id)
  const { bytes, key } = await adminPhotoContent(profile, id)
  await confirmDelivery(getSessionToken(req.headers.cookie), id, key, false, profile)
  await sendPhoto(res, bytes)
}))

accountPhotoRouter.get('/photos', requireClinicalAccess, async (_req, res) => {
  res.json(await listPatientPhotos(res.locals.user.id))
})
accountPhotoRouter.get('/photos/:id/content', requireClinicalAccess, rateLimit('photoDownload'), capacity, processing(async (req, res) => {
  const id = photoId.parse(req.params.id)
  await patientContent(res, id, 'PHOTO', () => patientPhotoContent(res.locals.user.id, id))
}))

accountPhotoRouter.get('/photo-submissions', requireClinicalAccess, async (_req, res) => {
  res.json(await listOwnPhotoSubmissions(res.locals.user.id))
})
accountPhotoRouter.post('/photo-submissions', requireTrustedOrigin, requireClinicalAccess, rateLimit('photoUpload'), capacity, readPhoto, processing(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'PHOTO_REQUIRED', 'Choose a photo to upload.')
  const result = await submitPhoto(res.locals.user.id, photoSubmissionInput.parse(req.body), req.file.buffer)
  res.status(result.duplicate ? 200 : 201).json(result)
}))
accountPhotoRouter.get('/photo-submissions/:id/content', requireClinicalAccess, rateLimit('photoDownload'), capacity, processing(async (req, res) => {
  const id = photoId.parse(req.params.id)
  await patientContent(res, id, 'SUBMISSION', () => ownSubmissionContent(res.locals.user.id, id))
}))

adminPhotoRouter.get('/:patientId/photo-submissions', async (req, res) => {
  res.json(await listAdminPhotoSubmissions(photoId.parse(req.params.patientId)))
})
adminPhotoRouter.get('/:patientId/photo-submissions/:id/content', rateLimit('photoDownload'), capacity, processing(async (req, res) => {
  const profile = photoId.parse(req.params.patientId)
  const id = photoId.parse(req.params.id)
  const { bytes, key } = await adminSubmissionContent(profile, id)
  await confirmDelivery(getSessionToken(req.headers.cookie), id, key, true, profile)
  await sendPhoto(res, bytes)
}))
adminPhotoRouter.post('/:patientId/photo-submissions/:id/review', requireTrustedOrigin, rateLimit('photoPublish'), async (req, res) => {
  await markPhotoReviewed(photoId.parse(req.params.patientId), res.locals.user.id, photoId.parse(req.params.id))
  res.status(204).end()
})
adminPhotoRouter.post('/:patientId/photo-submissions/:id/add-to-timeline', requireTrustedOrigin, rateLimit('photoPublish'), async (req, res) => {
  await addSubmissionToTimeline(photoId.parse(req.params.patientId), res.locals.user.id, photoId.parse(req.params.id))
  res.status(204).end()
})
