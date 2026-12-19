import { callbackSchema } from '../schemas/callback.js'
import { rateLimit, ipIdentity, emailIdentity } from '../middleware/rate-limit.js'
import { Router, json } from 'express'
import { postCallback } from '../controllers/callbacks.js'
import { HttpError } from '../middleware/errors.js'

export const callbacksRouter = Router()

callbacksRouter.route('/')
  .post(rateLimit('callback', ipIdentity), (req, _res, next) => {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.'))
    }
    next()
  }, json({ limit: 4096 }), rateLimit('intakeAccount', emailIdentity(callbackSchema)), postCallback)
  .all((_req, res, next) => {
    res.setHeader('Allow', 'POST')
    next(new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.'))
  })
