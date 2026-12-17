import { requireClinicalAccess } from '../middleware/clinical-access.js'
import { Router, json } from 'express'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { clinicalId } from '../schemas/clinical.js'
import { completionInput, feedbackInput, routineDate, routineRange, selectedRoutineDay } from '../schemas/routine.js'
import { readAdminRoutine, readPatientRoutine, reportFeedback, reportStep } from '../services/routine.js'

export const accountRoutineRouter = Router()
export const adminRoutineRouter = Router()
const write = [requireTrustedOrigin, json({ limit: '8kb' })]

accountRoutineRouter.get('/routine', requireClinicalAccess, async (req, res) => {
  const { date } = selectedRoutineDay.parse(req.query)
  res.json(await readPatientRoutine(res.locals.user.id, date))
})
accountRoutineRouter.put('/routine/:date/steps/:stepId', requireClinicalAccess, ...write, async (req, res) => {
  const { completed } = completionInput.parse(req.body)
  await reportStep(res.locals.user.id, routineDate.parse(req.params.date), clinicalId.parse(req.params.stepId), completed)
  res.status(204).end()
})
accountRoutineRouter.put('/routine/:date/feedback', requireClinicalAccess, ...write, async (req, res) => {
  const { carePlanId, text } = feedbackInput.parse(req.body)
  await reportFeedback(res.locals.user.id, routineDate.parse(req.params.date), carePlanId, text)
  res.status(204).end()
})
adminRoutineRouter.get('/:patientId/routine-progress', async (req, res) => {
  const { from, to } = routineRange.parse(req.query)
  res.json(await readAdminRoutine(clinicalId.parse(req.params.patientId), from, to))
})
