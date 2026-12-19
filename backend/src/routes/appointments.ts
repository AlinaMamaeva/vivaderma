import { appointmentSchema } from '../schemas/appointments.js'
import { rateLimit, ipIdentity, bookingIdentity, emailIdentity } from '../middleware/rate-limit.js'
import { Router, json, type RequestHandler } from 'express'
import { getAppointmentAvailability, postAppointment } from '../controllers/appointments.js'
import { getSessionToken, requireTrustedOrigin } from '../middleware/auth.js'
import { sessionFromToken } from '../services/auth.js'
import { HttpError } from '../middleware/errors.js'

export const appointmentsRouter = Router()

const identifyBookingPatient: RequestHandler = async (req, res, next) => {
  const token = getSessionToken(req.headers.cookie)
  if (!token) return next()
  const session = await sessionFromToken(token)
  if (!session) throw new HttpError(401, 'AUTH_REQUIRED', 'Your session expired. Please sign in again.')
  if (session.user.role !== 'PATIENT') return next()

  res.locals.bookingPatientUserId = session.user.id
  return requireTrustedOrigin(req, res, next)
}

appointmentsRouter.get('/availability', rateLimit('availability', ipIdentity), getAppointmentAvailability)
appointmentsRouter.post('/', rateLimit('booking', ipIdentity), (req, _res, next) => {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.'))
  }
  next()
}, identifyBookingPatient, json({ limit: '4kb' }), rateLimit('bookingActor', bookingIdentity), rateLimit('intakeAccount', emailIdentity(appointmentSchema)), postAppointment)
