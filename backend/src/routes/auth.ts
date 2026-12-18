import { accountSecurityRouter } from './account-security.js'
import { Router, json, type RequestHandler } from 'express'
import { login, logout, me, register } from '../controllers/auth.js'
import { authRateLimit, requireAuth, requireAuthConfiguration, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'

import { staffRouter } from './staff.js'
export const authRouter = Router()
authRouter.use('/staff', staffRouter)
const credentialLimit = authRateLimit(12, 15 * 60_000)
const sessionLimit = authRateLimit(120, 60_000)

const requireJson: RequestHandler = (req, _res, next) => {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.'))
  }
  next()
}
const credentials = [requireTrustedOrigin, credentialLimit, requireAuthConfiguration, requireJson, json({ limit: '2kb' })]

authRouter.post('/register', ...credentials, register)
authRouter.post('/login', ...credentials, login)
authRouter.post('/logout', requireTrustedOrigin, sessionLimit, logout)
authRouter.get('/me', sessionLimit, requireAuth, me)

authRouter.use('/security', accountSecurityRouter)
