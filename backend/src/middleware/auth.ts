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

export function authRateLimit(maxRequests: number, windowMs: number): RequestHandler {
  const requests = new Map<string, number>()
  let resetAt = 0

  return (req, res, next) => {
    const now = Date.now()
    if (now >= resetAt) {
      requests.clear()
      resetAt = now + windowMs
    }
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown'
    const count = requests.get(ip) ?? 0
    if (count >= maxRequests || (count === 0 && requests.size >= 10_000)) {
      res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000))
      return next(new HttpError(429, 'AUTH_RATE_LIMIT', 'Too many attempts. Please try again later.'))
    }
    requests.set(ip, count + 1)
    next()
  }
}
