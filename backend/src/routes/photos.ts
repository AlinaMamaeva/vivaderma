import { requireClinicalAccess } from '../middleware/clinical-access.js'
import { Router, type Response } from 'express'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { photoId, photoInput, photoSubmissionInput } from '../schemas/photos.js'
import { adminPhotoContent, listAdminPhotos, listPatientPhotos, patientPhotoContent, publishPhoto, uploadPhoto } from '../services/patient-photos.js'
import {
  addSubmissionToTimeline, adminSubmissionContent, listAdminPhotoSubmissions, listOwnPhotoSubmissions,
  markPhotoReviewed, ownSubmissionContent, submitPhoto,
} from '../services/photo-submissions.js'
import { readPhoto } from '../middleware/image-upload.js'

export const adminPhotoRouter = Router()
export const accountPhotoRouter = Router()

function sendPhoto(res: Response, bytes: Buffer) {
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'private, no-store')
  res.type('image/webp').send(bytes)
}

adminPhotoRouter.get('/:patientId/photos', async (req, res) => {
  res.json(await listAdminPhotos(photoId.parse(req.params.patientId)))
})
adminPhotoRouter.post('/:patientId/photos', requireTrustedOrigin, readPhoto, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'PHOTO_REQUIRED', 'Choose a photo to upload.')
  const input = photoInput.parse(req.body)
  res.status(201).json(await uploadPhoto(photoId.parse(req.params.patientId), res.locals.user.id, input, req.file.buffer))
})
adminPhotoRouter.post('/:patientId/photos/:id/publish', requireTrustedOrigin, async (req, res) => {
  await publishPhoto(photoId.parse(req.params.patientId), res.locals.user.id, photoId.parse(req.params.id))
  res.status(204).end()
})
adminPhotoRouter.get('/:patientId/photos/:id/content', async (req, res) => {
  sendPhoto(res, await adminPhotoContent(photoId.parse(req.params.patientId), photoId.parse(req.params.id)))
})

accountPhotoRouter.get('/photos', requireClinicalAccess, async (_req, res) => {
  res.json(await listPatientPhotos(res.locals.user.id))
})
accountPhotoRouter.get('/photos/:id/content', requireClinicalAccess, async (req, res) => {
  sendPhoto(res, await patientPhotoContent(res.locals.user.id, photoId.parse(req.params.id)))
})

accountPhotoRouter.get('/photo-submissions', requireClinicalAccess, async (_req, res) => {
  res.json(await listOwnPhotoSubmissions(res.locals.user.id))
})
accountPhotoRouter.post('/photo-submissions', requireTrustedOrigin, requireClinicalAccess, readPhoto, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'PHOTO_REQUIRED', 'Choose a photo to upload.')
  const result = await submitPhoto(res.locals.user.id, photoSubmissionInput.parse(req.body), req.file.buffer)
  res.status(result.duplicate ? 200 : 201).json(result)
})
accountPhotoRouter.get('/photo-submissions/:id/content', requireClinicalAccess, async (req, res) => {
  sendPhoto(res, await ownSubmissionContent(res.locals.user.id, photoId.parse(req.params.id)))
})

adminPhotoRouter.get('/:patientId/photo-submissions', async (req, res) => {
  res.json(await listAdminPhotoSubmissions(photoId.parse(req.params.patientId)))
})
adminPhotoRouter.get('/:patientId/photo-submissions/:id/content', async (req, res) => {
  sendPhoto(res, await adminSubmissionContent(photoId.parse(req.params.patientId), photoId.parse(req.params.id)))
})
adminPhotoRouter.post('/:patientId/photo-submissions/:id/review', requireTrustedOrigin, async (req, res) => {
  await markPhotoReviewed(photoId.parse(req.params.patientId), res.locals.user.id, photoId.parse(req.params.id))
  res.status(204).end()
})
adminPhotoRouter.post('/:patientId/photo-submissions/:id/add-to-timeline', requireTrustedOrigin, async (req, res) => {
  await addSubmissionToTimeline(photoId.parse(req.params.patientId), res.locals.user.id, photoId.parse(req.params.id))
  res.status(204).end()
})
