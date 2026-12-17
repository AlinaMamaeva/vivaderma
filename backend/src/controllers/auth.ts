import type { Request, Response } from 'express'
import { authSettings } from '../config/auth.js'
import { getSessionToken } from '../middleware/auth.js'
import { guestCartToken, clearGuestCartToken } from '../middleware/guest-cart-cookie.js'
import { mergeGuestCart } from '../services/cart.js'
import { HttpError } from '../middleware/errors.js'
import { loginSchema, registerSchema } from '../schemas/auth.js'
import { authenticate, issueSession, registerPatient, revokeSession, sessionFromToken, type AuthUser } from '../services/auth.js'

async function signInResponse(req: Request, res: Response, account: AuthUser & { sessionVersion: number }, status: number) {
  const { sessionVersion, ...user } = account
  const jwt = await issueSession(user.id, sessionVersion)
  const guestToken = guestCartToken(req)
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
  const result = registerSchema.safeParse(req.body)
  if (!result.success) {
    throw new HttpError(400, 'INVALID_REGISTRATION', 'Enter your name, a valid email, and a password of at least 12 characters and at most 72 UTF-8 bytes.')
  }
  await signInResponse(req, res, await registerPatient(result.data), 201)
}

export async function login(req: Request, res: Response) {
  const result = loginSchema.safeParse(req.body)
  if (!result.success) {
    throw new HttpError(400, 'INVALID_LOGIN', 'Enter a valid email and password.')
  }
  await signInResponse(req, res, await authenticate(result.data), 200)
}

export async function logout(req: Request, res: Response) {
  const session = await sessionFromToken(getSessionToken(req.headers.cookie))
  if (session) await revokeSession(session.id)
  res.clearCookie(authSettings.cookieName, authSettings.cookieOptions)
  res.status(204).end()
}

export function me(_req: Request, res: Response<unknown, { user?: AuthUser }>) {
  res.json({ user: res.locals.user })
}
