import { clinicalPreview } from '../config/environment.js'
import { verifiedProfile } from '../middleware/clinical-access.js'
import { requestPublicAccountEmail } from '../services/account-intake.js'
import { rateLimit, ipIdentity, emailIdentity, authenticatedLimit, resetIdentity, credentialWork, intakeWork } from '../middleware/rate-limit.js'
import { authorize } from '../middleware/staff.js'
import { Router, json, type RequestHandler } from 'express'
import { z } from 'zod'
import { prisma } from '../config/database.js'
import { authSettings } from '../config/auth.js'
import { requireAuth, requireRole, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { accountEmail, accountPassword } from '../schemas/auth.js'
import type { AuthUser } from '../services/auth.js'
import { accountEmailMode } from '../services/account-email.js'
import { changeAccountPassword, requestAccountEmail, resetAccountPassword, revokeAllAccountSessions, verifyAccountEmail } from '../services/account-security.js'
import { acceptedInvitations, acceptInvitation, approveInvitationLink, issueInvitationCode, patientInvitations, revokeInvitation, sendInvitation } from '../services/patient-invitations.js'

export const accountSecurityRouter = Router()
const write = [requireTrustedOrigin, json({ limit: '4kb' })]
const resendLimit = rateLimit('securityActor')
const invitationLimit = rateLimit('invitations')
const passwordLimit = rateLimit('securityActor')
const tokenLimit = rateLimit('securityVerify')
const linkLimit = rateLimit('link')
const language = z.enum(['en', 'ru']).default('en')
const token = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
const password = accountPassword.pipe(z.string().min(12))
const recoveryInput = z.strictObject({ email: accountEmail, language })
const resetInput = z.strictObject({ token, password })
const recoveryLimit = rateLimit('recoveryAccount', emailIdentity(recoveryInput))
const identity: RequestHandler = (req, res, next) => {
  if (req.get('X-Private-Identity') !== res.locals.user.id) throw new HttpError(409, 'PRIVATE_IDENTITY_CHANGED', 'Refresh your account and try again.')
  next()
}
accountSecurityRouter.post('/forgot-password', requireTrustedOrigin, rateLimit('recoveryIp', ipIdentity), json({ limit: '4kb' }), recoveryLimit, intakeWork(async (req, res) => {
  const input = recoveryInput.parse(req.body)
  await requestPublicAccountEmail('RESET', input.email, input.language)
  res.sendStatus(204)
}))
accountSecurityRouter.post('/reset-password', requireTrustedOrigin, rateLimit('securityTokenIp', ipIdentity), json({ limit: '4kb' }), rateLimit('resetToken', resetIdentity(resetInput)), credentialWork(async (req, res) => {
  const input = resetInput.parse(req.body)
  await resetAccountPassword(input.token, input.password)
  res.clearCookie(authSettings.cookieName, authSettings.cookieOptions).sendStatus(204)
}))
accountSecurityRouter.delete('/sessions', requireAuth, identity, requireTrustedOrigin, async (_req, res) => {
  await revokeAllAccountSessions(requiredActor(res.locals.user))
  res.clearCookie(authSettings.cookieName, authSettings.cookieOptions).sendStatus(204)
})
accountSecurityRouter.delete('/sessions/:id', requireAuth, identity, requireTrustedOrigin, async (req, res) => {
  const id = z.uuid().parse(req.params.id)
  await prisma.authSession.deleteMany({ where: { id, userId: requiredActor(res.locals.user) } })
  if (id === res.locals.sessionId) res.clearCookie(authSettings.cookieName, authSettings.cookieOptions)
  res.sendStatus(204)
})
accountSecurityRouter.use(rateLimit('protectedIp', ipIdentity), requireAuth, identity)
accountSecurityRouter.get('/settings', authenticatedLimit, async (_req, res) => {
  const { id, emailVerifiedAt } = res.locals.user
  const sessions = await prisma.authSession.findMany({ where: { userId: id, expiresAt: { gt: new Date() } },
    select: { id: true, createdAt: true, expiresAt: true }, orderBy: { createdAt: 'desc' } })
  const clinical = clinicalPreview && res.locals.user.role === 'PATIENT'
    ? { identityVerified: !!emailVerifiedAt && !!(await verifiedProfile(id)) } : {}
  res.json({ ...clinical, emailVerifiedAt, provider: accountEmailMode(), sessions: sessions.map((session) =>
    ({ ...session, current: session.id === res.locals.sessionId })) })
})
accountSecurityRouter.post('/resend-verification', requireRole('PATIENT'), ...write, resendLimit, async (req, res) => {
  const input = z.strictObject({ language }).parse(req.body)
  if (!res.locals.user) throw new HttpError(401, "AUTH_REQUIRED", "Please sign in.")
  await requestAccountEmail(res.locals.user.email, 'VERIFY', input.language)
  res.sendStatus(204)
})
accountSecurityRouter.post('/verify-email', requireRole('PATIENT'), ...write, tokenLimit, async (req, res) => {
  await verifyAccountEmail(requiredActor(res.locals.user), z.strictObject({ token }).parse(req.body).token)
  res.sendStatus(204)
})
accountSecurityRouter.post('/password', ...write, passwordLimit, credentialWork(async (req, res) => {
  const input = z.strictObject({ current: accountPassword.pipe(z.string().min(1)), password }).parse(req.body)
  if (res.locals.user.role === 'ADMIN') await authorize(res, 'password', 'PASSWORD', 'STAFF', res.locals.user.id)
  await changeAccountPassword(res.locals.user.id, input.current, input.password, res.locals.sessionId)
  res.clearCookie(authSettings.cookieName, authSettings.cookieOptions).sendStatus(204)
}))
function requiredActor(user?: AuthUser) {
  if (!user) throw new HttpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.')
  return user.id
}
accountSecurityRouter.get('/invitations', requireRole('PATIENT'), rateLimit('actorRead'), async (_req, res) => {
  res.json(await acceptedInvitations(requiredActor(res.locals.user)))
})
accountSecurityRouter.post('/invitations/accept', requireRole('PATIENT'), ...write, linkLimit, async (req, res) => {
  await acceptInvitation(requiredActor(res.locals.user), z.strictObject({ token }).parse(req.body).token)
  res.sendStatus(204)
})
accountSecurityRouter.post('/invitations/:id/code', requireRole('PATIENT'), requireTrustedOrigin, linkLimit, async (req, res) => {
  res.json(await issueInvitationCode(requiredActor(res.locals.user), z.uuid().parse(req.params.id)))
})

export const adminInvitationRouter = Router()
adminInvitationRouter.use(identity)
adminInvitationRouter.get('/:patientId/invitations', async (req, res) => {
  res.json(await patientInvitations(z.uuid().parse(req.params.patientId)))
})
adminInvitationRouter.post('/:patientId/invitations', ...write, invitationLimit, async (req, res) => {
  const input = z.strictObject({ resend: z.boolean().default(false), language }).parse(req.body)
  res.status(201).json(await sendInvitation(z.uuid().parse(req.params.patientId), res.locals.user.id, input.resend, input.language, res.locals.sessionId))
})
adminInvitationRouter.delete('/:patientId/invitations/:id', requireTrustedOrigin, linkLimit, async (req, res) => {
  await revokeInvitation(z.uuid().parse(req.params.patientId), z.uuid().parse(req.params.id), res.locals.user.id, res.locals.sessionId)
  res.sendStatus(204)
})
adminInvitationRouter.post('/:patientId/invitations/:id/link', ...write, linkLimit, async (req, res) => {
  const { code } = z.strictObject({ code: z.string().regex(/^\d{8}$/), confirmedIdentity: z.literal(true) }).parse(req.body)
  await approveInvitationLink(z.uuid().parse(req.params.patientId), z.uuid().parse(req.params.id), code, res.locals.user.id, res.locals.sessionId)
  res.sendStatus(204)
})
