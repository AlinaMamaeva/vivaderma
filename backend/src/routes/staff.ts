import { rateLimit, ipIdentity } from '../middleware/rate-limit.js'
import { Router, json } from 'express'
import { z } from 'zod'
import { authSettings } from '../config/auth.js'
import { prisma } from '../config/database.js'
import { requireAuth, requireRole, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { authorize, permits } from '../middleware/staff.js'
import { event, finish, elevate, manage, regenerate } from '../services/staff.js'

export const staffRouter = Router()
export const challengeName = authSettings.cookieName + '-challenge'
staffRouter.use(requireTrustedOrigin, json({ limit: '2kb' }), (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
export function challengeCookie(header?: string) {
  const prefix = challengeName + '='
  return header?.split(';').map(s => s.trim()).find(s => s.startsWith(prefix))?.slice(prefix.length)
}
staffRouter.post('/verify', rateLimit('mfaIp', ipIdentity), rateLimit('mfaChallenge', req => {
  const challenge = challengeCookie(req.headers.cookie)
  return challenge && /^[a-f0-9]{64}$/.test(challenge) ? 'challenge:' + challenge : undefined
}), async (req, res) => {
  const challenge = challengeCookie(req.headers.cookie)
  if (!challenge) throw new HttpError(403, 'MFA_FAILED', 'Restart sign-in.')
  const { token, ...result } = await finish(challenge, z.string().min(1).max(64).parse(req.body.code))
  res.cookie(authSettings.cookieName, token, { ...authSettings.cookieOptions, maxAge: 28800000 }).clearCookie(challengeName, authSettings.cookieOptions).json(result)
})
staffRouter.use(rateLimit('protectedIp', ipIdentity), requireAuth, requireRole('ADMIN'))
staffRouter.post('/activity', rateLimit('staffActivity'), async (_req, res) => {
  await prisma.authSession.updateMany({ where: { id: res.locals.sessionId, activityAt: { gt: new Date(Date.now()-900000) } },
    data: { activityAt: new Date() } })
  res.sendStatus(204)
})
staffRouter.post('/step', rateLimit('mfaActor'), async (req, res) => {
  const { code, scope } = z.strictObject({ code: z.string().max(32), scope: z.enum(['identity','refund','codes','reset','staff','password']) }).parse(req.body)
  if (!permits(res.locals.user.staffRole, scope)) {
    await event(prisma, res.locals.user.id, 'STEP_UP_' + scope, 'DENIED')
    throw new HttpError(403, 'FORBIDDEN', 'Access denied.')
  }
  await elevate(res.locals.user.id, res.locals.sessionId, code, scope)
  res.sendStatus(204)
})
staffRouter.post('/codes', rateLimit('securityActor'), async (_req, res) => {
  await authorize(res, 'codes', 'REGENERATE', 'STAFF', res.locals.user.id)
  res.json(await regenerate(res.locals.user.id, res.locals.sessionId))
})
staffRouter.post('/manage/:id', rateLimit('securityActor'), async (req, res) => {
  const id = z.uuid().parse(req.params.id)
  const change = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('reset') }),
    z.strictObject({ kind: z.literal('staff'), active: z.boolean(), role: z.enum(['OWNER','CLINICIAN','RECEPTIONIST','SHOP_MANAGER']) }),
  ]).parse(req.body)
  await authorize(res, change.kind, change.kind, 'STAFF', id)
  await manage(res.locals.user.id, res.locals.sessionId, id, change)
  res.sendStatus(204)
})
