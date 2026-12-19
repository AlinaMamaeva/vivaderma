import { authenticatedLimit } from '../middleware/rate-limit.js'
import { patientSmsRouter } from './sms.js'
import { Router, json } from 'express'
import { accountMessagingRouter } from './patient-messaging.js'
import { accountRoutineRouter } from './routine.js'
import { accountPhotoRouter } from './photos.js'
import { accountClinicalRouter } from './clinical.js'
import { getOwnAppointments, getOwnProfile, patchOwnProfile } from '../controllers/patients.js'
import { requireAuth, requireRole, requireTrustedOrigin } from '../middleware/auth.js'

export const accountRouter = Router()
accountRouter.use(requireAuth, requireRole('PATIENT'), authenticatedLimit)
accountRouter.get('/profile', getOwnProfile)
accountRouter.patch('/profile', requireTrustedOrigin, json({ limit: '2kb' }), patchOwnProfile)
accountRouter.get('/appointments', getOwnAppointments)
accountRouter.use('/', accountClinicalRouter)
accountRouter.use('/', accountPhotoRouter)
accountRouter.use('/', accountRoutineRouter)

accountRouter.use('/messages', accountMessagingRouter)

accountRouter.use('/sms', patientSmsRouter)
