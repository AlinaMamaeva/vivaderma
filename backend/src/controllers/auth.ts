import { requestPublicAccountEmail } from '../services/account-intake.js'
import { shopPreview, bookingPreview } from '../config/environment.js'
import { limitNetwork } from '../middleware/rate-limit.js'
import { begin, discardChallenge } from '../services/staff.js'
import { challengeName, challengeCookie } from '../routes/staff.js'
import type { Request, Response } from 'express'
import { authSettings } from '../config/auth.js'
import { getSessionToken } from '../middleware/auth.js'
import { guestCartToken, clearGuestCartToken } from '../middleware/guest-cart-cookie.js'
import { mergeGuestCart } from '../services/cart.js'
import { HttpError } from '../middleware/errors.js'
import { loginSchema, registrationRequestSchema, registrationVerifySchema, registrationCompleteSchema } from '../schemas/auth.js'
import { authenticate, issueSession, completeRegistration, verifyRegistration, revokeSession, sessionFromToken, type AuthUser } from '../services/auth.js'

async function signInResponse(req: Request, res: Response, account: AuthUser & { sessionVersion: number }, status: number) {
  const existing = challengeCookie(req.headers.cookie)
  if (existing) {
    await discardChallenge(existing)
    res.clearCookie(challengeName, authSettings.cookieOptions)
  }
  const { sessionVersion, ...user } = account
  const jwt = await issueSession(user.id, sessionVersion)
  const guestToken = bookingPreview && !shopPreview ? undefined : guestCartToken(req)
  if (guestToken) {
    await mergeGuestCart(user.id, guestToken)
  }
  res.cookie(authSettings.cookieName, jwt, {
    ...authSettings.cookieOptions,
    maxAge: authSettings.lifetimeSeconds * 1000,
  })
  if (guestToken) clearGuestCartToken(res)
  res.status(status).json({ user })
}

export async function register(req: Request, res: Response) {
  const { email, language } = registrationRequestSchema.parse(req.body)
  await requestPublicAccountEmail('REGISTER', email, language)
  res.status(202).json({ message: 'If this address can receive account email, we will send instructions to continue.' })
}

export async function registrationVerification(req: Request, res: Response) {
  const { token } = registrationVerifySchema.parse(req.body)
  await verifyRegistration(token)
  res.sendStatus(204)
}

export async function registrationCompletion(req: Request, res: Response) {
  const result = registrationCompleteSchema.safeParse(req.body)
  if (!result.success) throw new HttpError(400, 'INVALID_REGISTRATION', 'Enter your name and a password of at least 12 characters and at most 72 UTF-8 bytes.')
  await signInResponse(req, res, await completeRegistration(result.data), 201)
}

export async function login(req: Request, res: Response) {
  const { enrollment, ...input } = req.body ?? {}
  const result = loginSchema.safeParse(input)
  if (!result.success) {
    throw new HttpError(400, 'INVALID_LOGIN', 'Enter a valid email and password.')
  }
  const account = await authenticate(result.data)
  if (account.role === 'ADMIN') {
    const { challenge, ...data } = await begin(account.id, account.sessionVersion, typeof enrollment === 'string' ? enrollment : undefined)
    if (challenge) res.cookie(challengeName, challenge, { ...authSettings.cookieOptions, maxAge: 180000 })
    res.set('Cache-Control', 'no-store').status(202).json(data)
    return
  }
  await signInResponse(req, res, account, 200)
}

export async function logout(req: Request, res: Response) {
  const session = await sessionFromToken(getSessionToken(req.headers.cookie))
  const challenge = challengeCookie(req.headers.cookie)
  if (challenge && /^[a-f0-9]{64}$/.test(challenge)) {
    // Only an unauthenticated challenge cancellation needs a network budget.
    // Revoking an authenticated session must remain available when the
    // limiter is exhausted or its storage is temporarily unavailable.
    if (!session) await limitNetwork('logoutIp', req, res)
    await discardChallenge(challenge)
  }
  res.clearCookie(challengeName, authSettings.cookieOptions)
  if (session) await revokeSession(session.id)
  res.clearCookie(authSettings.cookieName, authSettings.cookieOptions)
  res.status(204).end()
}

export function me(_req: Request, res: Response<unknown, { user?: AuthUser }>) {
  res.json({ user: res.locals.user })
}
