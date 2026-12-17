import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/errors.js'
import { contactSchema } from '../schemas/contact.js'
import { saveContactMessage } from '../services/contact.js'

export const postContact: RequestHandler = async (req, res) => {
  const result = contactSchema.safeParse(req.body)
  if (!result.success) {
    throw new HttpError(400, 'INVALID_CONTACT', 'Please enter your name, a valid email address, a subject, and a message of up to 2,000 characters.')
  }

  res.status(201).json(await saveContactMessage(result.data))
}
