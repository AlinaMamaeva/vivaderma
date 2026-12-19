import { registrationVerifySchema, registrationCompleteSchema } from '../schemas/auth.js'
import { rateLimit, ipIdentity, resetIdentity, credentialAccount, credentialWork, intakeWork } from '../middleware/rate-limit.js'
import { accountSecurityRouter } from './account-security.js'
import { Router, json, type RequestHandler } from 'express'
import { login, logout, me, register, registrationVerification, registrationCompletion } from '../controllers/auth.js'
import { requireAuth, requireAuthConfiguration, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'

import { staffRouter } from './staff.js'
export const authRouter = Router()
authRouter.use('/staff', staffRouter)
const credentialLimit = rateLimit('credentialsIp', ipIdentity)

const requireJson: RequestHandler = (req, _res, next) => {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json.'))
  }
  next()
}
const boundedJson = [requireAuthConfiguration, requireJson, json({ limit: '2kb' })]
const credentials = [requireTrustedOrigin, credentialLimit, ...boundedJson]
const registrationRequests = [requireTrustedOrigin, rateLimit('registrationIp', ipIdentity), ...boundedJson]
const registrationProof = [requireTrustedOrigin, rateLimit('registrationProofIp', ipIdentity), ...boundedJson]

authRouter.post('/register', ...registrationRequests, credentialAccount('registrationAccount'), intakeWork(register))
authRouter.post('/register/verify', ...registrationProof, rateLimit('registrationToken', resetIdentity(registrationVerifySchema)), registrationVerification)
authRouter.post('/register/complete', ...registrationProof, rateLimit('registrationToken', resetIdentity(registrationCompleteSchema)), credentialWork(registrationCompletion))
authRouter.post('/login', ...credentials, credentialAccount('loginAccount'), credentialWork(login))
authRouter.post('/logout', requireTrustedOrigin, logout)
authRouter.get('/me', rateLimit('sessionIp', ipIdentity), requireAuth, rateLimit('sessionActor'), me)

authRouter.use('/security', accountSecurityRouter)
