import { contactSchema } from '../schemas/contact.js'
import { Router, json } from 'express'
import { postContact } from '../controllers/contact.js'
import { rateLimit, ipIdentity, emailIdentity } from '../middleware/rate-limit.js'
import { HttpError } from '../middleware/errors.js'

export const contactRouter = Router()

contactRouter.route('/')
  .post(rateLimit('contact', ipIdentity), (req, _res, next) => {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.'))
    }
    next()
  }, json({ limit: '16kb' }), rateLimit('intakeAccount', emailIdentity(contactSchema)), postContact)
  .all((_req, res, next) => {
    res.setHeader('Allow', 'POST')
    next(new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.'))
  })
