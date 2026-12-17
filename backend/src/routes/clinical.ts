import { requireClinicalAccess } from '../middleware/clinical-access.js'
import { Router, json } from 'express'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { clinicalId, planInput, visitInput } from '../schemas/clinical.js'
import { adminPlans, adminVisits, correctVisit, publishedPlans, publishedVisits, publishPlan, publishVisit, savePlan, saveVisit } from '../services/clinical.js'

export const adminClinicalRouter = Router()
export const accountClinicalRouter = Router()
const write = [requireTrustedOrigin, json({ limit: '512kb' })]

adminClinicalRouter.get('/:patientId/visits', async (req, res) => {
  res.json(await adminVisits(clinicalId.parse(req.params.patientId)))
})
adminClinicalRouter.post('/:patientId/visits', ...write, async (req, res) => {
  res.status(201).json(await saveVisit(clinicalId.parse(req.params.patientId), res.locals.user.id, visitInput.parse(req.body)))
})
adminClinicalRouter.patch('/:patientId/visits/:id', ...write, async (req, res) => {
  res.json(await saveVisit(clinicalId.parse(req.params.patientId), res.locals.user.id, visitInput.parse(req.body), clinicalId.parse(req.params.id)))
})
adminClinicalRouter.post('/:patientId/visits/:id/correction', requireTrustedOrigin, async (req, res) => {
  res.status(201).json(await correctVisit(clinicalId.parse(req.params.patientId), res.locals.user.id, clinicalId.parse(req.params.id)))
})
adminClinicalRouter.post('/:patientId/visits/:id/publish', requireTrustedOrigin, async (req, res) => {
  await publishVisit(clinicalId.parse(req.params.patientId), res.locals.user.id, clinicalId.parse(req.params.id))
  res.status(204).end()
})
adminClinicalRouter.get('/:patientId/care-plans', async (req, res) => {
  res.json(await adminPlans(clinicalId.parse(req.params.patientId)))
})
adminClinicalRouter.post('/:patientId/care-plans', ...write, async (req, res) => {
  res.status(201).json(await savePlan(clinicalId.parse(req.params.patientId), res.locals.user.id, planInput.parse(req.body)))
})
adminClinicalRouter.patch('/:patientId/care-plans/:id', ...write, async (req, res) => {
  res.json(await savePlan(clinicalId.parse(req.params.patientId), res.locals.user.id, planInput.parse(req.body), clinicalId.parse(req.params.id)))
})
adminClinicalRouter.post('/:patientId/care-plans/:id/publish', requireTrustedOrigin, async (req, res) => {
  await publishPlan(clinicalId.parse(req.params.patientId), res.locals.user.id, clinicalId.parse(req.params.id))
  res.status(204).end()
})
accountClinicalRouter.get('/visits', requireClinicalAccess, async (_req, res) => {
  res.json(await publishedVisits(res.locals.user.id))
})
accountClinicalRouter.get('/care-plans', requireClinicalAccess, async (_req, res) => {
  res.json(await publishedPlans(res.locals.user.id))
})
