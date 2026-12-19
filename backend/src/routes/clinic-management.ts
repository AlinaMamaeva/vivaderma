import { rateLimit, ipIdentity } from '../middleware/rate-limit.js'
import { Router, json } from 'express'
import { environment } from '../config/environment.js'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { readPhoto } from '../middleware/image-upload.js'
import { HttpError } from '../middleware/errors.js'
import { catalogFilter, categoryInput, categoryKey, treatmentFilters, treatmentInput, treatmentKey } from '../schemas/catalog.js'
import { scheduleInput } from '../schemas/schedule.js'
import { listAdminTreatments, listCategories, listPublishedTreatments, readTreatmentImage, replaceTreatmentImage, saveCategory, saveTreatment } from '../services/catalog.js'
import { changeClinicSchedule, ensureClinicSchedule, readClinicSchedule } from '../services/clinic-schedule.js'

export const publicCatalogRouter = Router()
export const adminClinicRouter = Router()
const edit = [requireTrustedOrigin, json({ limit: '384kb' })]

if (environment.PUBLIC_RELEASE_ONLY !== 'true') publicCatalogRouter.get('/clinic/hours', rateLimit('catalog', ipIdentity), async (_req, res) => {
  await ensureClinicSchedule()
  const { weekly, timeZone } = await readClinicSchedule()
  res.json({ weekly, timeZone })
})

publicCatalogRouter.get('/treatments', rateLimit('catalog', ipIdentity), async (req, res) => {
  const treatments = await listPublishedTreatments(catalogFilter.parse(req.query).program)
  res.json(environment.PUBLIC_RELEASE_ONLY === 'true'
    ? treatments.map(treatment => ({ ...treatment, preparation: '', aftercare: '' })) : treatments)
})
publicCatalogRouter.get('/treatments/:id/image', rateLimit('publicImages', ipIdentity), async (req, res) => {
  res.set('X-Content-Type-Options', 'nosniff').type('image/webp').send(await readTreatmentImage(treatmentKey.parse(req.params.id), false))
})

adminClinicRouter.get('/treatments', async (req, res) => {
  res.json(await listAdminTreatments(treatmentFilters.parse(req.query)))
})
adminClinicRouter.post('/treatments', ...edit, async (req, res) => {
  res.status(201).json(await saveTreatment(treatmentInput.parse(req.body), res.locals.user.id))
})
adminClinicRouter.put('/treatments/:id', ...edit, async (req, res) => {
  res.json(await saveTreatment(treatmentInput.parse(req.body), res.locals.user.id, treatmentKey.parse(req.params.id)))
})
adminClinicRouter.get('/treatments/:id/image', async (req, res) => {
  res.set('X-Content-Type-Options', 'nosniff').type('image/webp').send(await readTreatmentImage(treatmentKey.parse(req.params.id), true))
})
adminClinicRouter.put('/treatments/:id/image', requireTrustedOrigin, rateLimit('adminImageUpload'), readPhoto, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'IMAGE_REQUIRED', 'Choose an image to upload.')
  await replaceTreatmentImage(treatmentKey.parse(req.params.id), req.file.buffer, res.locals.user.id)
  res.status(204).end()
})
adminClinicRouter.get('/treatment-categories', async (_req, res) => { res.json(await listCategories()) })
adminClinicRouter.post('/treatment-categories', ...edit, async (req, res) => {
  res.status(201).json(await saveCategory(categoryInput.parse(req.body), res.locals.user.id))
})
adminClinicRouter.put('/treatment-categories/:id', ...edit, async (req, res) => {
  res.json(await saveCategory(categoryInput.parse(req.body), res.locals.user.id, categoryKey.parse(req.params.id)))
})
adminClinicRouter.get('/settings/schedule', async (_req, res) => {
  await ensureClinicSchedule()
  res.json(await readClinicSchedule())
})
adminClinicRouter.post('/settings/schedule/preview', ...edit, async (req, res) => {
  res.json(await changeClinicSchedule(scheduleInput.parse(req.body), res.locals.user.id, false))
})
adminClinicRouter.put('/settings/schedule', ...edit, async (req, res) => {
  res.json(await changeClinicSchedule(scheduleInput.parse(req.body), res.locals.user.id, true))
})
