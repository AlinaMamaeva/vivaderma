import { authenticatedLimit } from '../middleware/rate-limit.js'
import { gate } from '../middleware/staff.js'
import { adminInvitationRouter } from './account-security.js'
import { writingRouter } from './writing.js'
import { z } from 'zod'
import { getRescheduleAvailability, rescheduleAppointment } from '../services/appointments.js'
import { adminSmsRouter } from './sms.js'
import { Router, json } from 'express'
import { adminMessagingRouter } from './patient-messaging.js'
import { adminClinicRouter } from './clinic-management.js'
import { adminShopRouter } from './shop.js'
import { adminStripeRouter } from './stripe.js'
import { adminOrdersRouter } from './orders.js'
import { adminRoutineRouter } from './routine.js'
import { adminPhotoRouter } from './photos.js'
import { adminClinicalRouter } from './clinical.js'
import { getAdminPatientAppointments, getAdminPatientOverview, getAdminProfile, getAdminProfiles, patchAdminProfile, postAdminProfile } from '../controllers/patients.js'
import { getAppointment, getAppointments, getCallbacks, getMessage, getMessages, getOverview, patchAppointment, patchCallback, patchMessage } from '../controllers/admin.js'
import { requireAuth, requireRole, requireTrustedOrigin } from '../middleware/auth.js'

export const adminRouter = Router()
adminRouter.use(requireAuth, authenticatedLimit, gate, requireRole('ADMIN'))
const update = [requireTrustedOrigin, json({ limit: '2kb' })]

adminRouter.get('/dashboard', getOverview)
adminRouter.get('/appointments', getAppointments)
adminRouter.get('/appointments/:id', getAppointment)
adminRouter.patch('/appointments/:id/status', ...update, patchAppointment)
adminRouter.get('/appointments/:id/schedule', async (req, res) => {
  res.json(await getRescheduleAvailability(z.uuid().parse(req.params.id)))
})
adminRouter.patch('/appointments/:id/schedule', ...update, async (req, res) => {
  const { date, startsAt } = z.strictObject({ date: z.iso.date(), startsAt: z.iso.datetime({ offset: true }) }).parse(req.body)
  await rescheduleAppointment(z.uuid().parse(req.params.id), date, startsAt, res.locals.user.id)
  res.sendStatus(204)
})
adminRouter.get('/messages', getMessages)
adminRouter.get('/messages/:id', getMessage)
adminRouter.patch('/messages/:id/read', ...update, patchMessage)
adminRouter.get('/callbacks', getCallbacks)
adminRouter.patch('/callbacks/:id/status', ...update, patchCallback)

adminRouter.get('/patients', getAdminProfiles)
adminRouter.post('/patients', ...update, postAdminProfile)
adminRouter.get('/patients/:id', getAdminProfile)
adminRouter.patch('/patients/:id', ...update, patchAdminProfile)
adminRouter.get('/patients/:id/appointments', getAdminPatientAppointments)
adminRouter.get('/patients/:id/overview', getAdminPatientOverview)
adminRouter.use('/patients', adminClinicalRouter)
adminRouter.use('/patients', adminPhotoRouter)
adminRouter.use('/patients', adminRoutineRouter)
adminRouter.use('/', adminClinicRouter)
adminRouter.use('/shop', adminShopRouter)

adminRouter.use('/', adminOrdersRouter)
adminRouter.use('/', adminStripeRouter)

adminRouter.use('/patient-messages', adminMessagingRouter)

adminRouter.use('/sms', adminSmsRouter)

adminRouter.use('/writing', writingRouter)

adminRouter.use('/patients', adminInvitationRouter)
