import type { RequestHandler } from 'express'
import { authSettings, authSigningKey } from '../config/auth.js'
import type { UserRole } from '../generated/prisma/client.js'
import { sessionFromToken, type AuthUser } from '../services/auth.js'
import { HttpError } from './errors.js'

type AuthLocals = { user?: AuthUser; sessionId?: string }

export function getSessionToken(header: string | undefined) {
  const prefix = `${authSettings.cookieName}=`
  const cookie = header?.split(';').map((entry) => entry.trim()).find((entry) => entry.startsWith(prefix))
  return cookie?.slice(prefix.length)
}

export const requireAuth: RequestHandler<{}, unknown, unknown, unknown, AuthLocals> = async (req, res, next) => {
  const session = await sessionFromToken(getSessionToken(req.headers.cookie))
  if (!session) throw new HttpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.')
  const actor = req.get('X-Step-Actor')
  if (actor && actor !== session.user.id) throw new HttpError(409, 'PRIVATE_IDENTITY_CHANGED', 'The active account changed.')
  res.locals.user = session.user
  res.locals.sessionId = session.id
  next()
}

export function requireRole(role: UserRole): RequestHandler<{}, unknown, unknown, unknown, AuthLocals> {
  return (_req, res, next) => {
    if (!res.locals.user) return next(new HttpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.'))
    if (res.locals.user.role !== role) return next(new HttpError(403, 'FORBIDDEN', 'You do not have access to this area.'))
    next()
  }
}

export const requireTrustedOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.get('Origin')
  if (!origin || !authSettings.allowedOrigins.includes(origin)) {
    return next(new HttpError(403, 'UNTRUSTED_ORIGIN', 'This request was not allowed.'))
  }
  next()
}

export const requireAuthConfiguration: RequestHandler = (_req, _res, next) => {
  authSigningKey()
  next()
}
