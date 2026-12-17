import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/errors.js'
import { callbackSchema } from '../schemas/callback.js'
import { createCallback } from '../services/callbacks.js'

export const postCallback: RequestHandler = async (req, res) => {
  const result = callbackSchema.safeParse(req.body)
  if (!result.success) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Enter your name, a valid email address, and a valid phone number.')
  }
  res.status(201).json(await createCallback(result.data))
}
