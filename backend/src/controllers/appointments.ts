import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/errors.js'
import { appointmentSchema, availabilityQuerySchema } from '../schemas/appointments.js'
import { getAvailability, requestAppointment } from '../services/appointments.js'

export const getAppointmentAvailability: RequestHandler = async (req, res) => {
  const query = availabilityQuerySchema.parse(req.query)
  res.json(await getAvailability(query.treatmentId))
}

export const postAppointment: RequestHandler = async (req, res) => {
  const result = appointmentSchema.safeParse(req.body)
  if (!result.success) {
    throw new HttpError(400, 'INVALID_APPOINTMENT', 'Choose a treatment, date and time, and enter valid contact details.')
  }

  res.status(201).json(await requestAppointment(result.data, res.locals.bookingPatientUserId))
}
