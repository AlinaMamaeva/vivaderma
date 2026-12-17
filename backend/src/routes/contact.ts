import { Router, json } from 'express'
import { postContact } from '../controllers/contact.js'
import { limitContactRequests } from '../middleware/contact-rate-limit.js'
import { HttpError } from '../middleware/errors.js'

export const contactRouter = Router()

contactRouter.route('/')
  .post(limitContactRequests, (req, _res, next) => {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.'))
    }
    next()
  }, json({ limit: '16kb' }), postContact)
  .all((_req, res, next) => {
    res.setHeader('Allow', 'POST')
    next(new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.'))
  })
