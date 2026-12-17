import type { CookieOptions } from 'express'
import { environment } from './environment.js'
import { HttpError } from '../middleware/errors.js'

const secure = process.env.NODE_ENV === 'production' || environment.AUTH_COOKIE_SECURE !== 'false'

export const authSettings = {
  issuer: 'vivaderma-api',
  audience: 'vivaderma-web',
  lifetimeSeconds: 8 * 60 * 60,
  cookieName: secure ? '__Host-vivaderma-session' : 'vivaderma-session',
  cookieOptions: { httpOnly: true, secure, sameSite: 'lax', path: '/' } satisfies CookieOptions,
  allowedOrigins: environment.CORS_ORIGINS.filter((origin) => !secure || origin.startsWith('https://')),
}

export function authSigningKey() {
  if (!environment.AUTH_JWT_SECRET) {
    throw new HttpError(503, 'AUTH_UNAVAILABLE', 'Sign-in is temporarily unavailable.')
  }
  return Buffer.from(environment.AUTH_JWT_SECRET, 'hex')
}
