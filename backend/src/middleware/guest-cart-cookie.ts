import type { Request, Response } from 'express'
import { randomBytes } from 'node:crypto'
import { authSettings } from '../config/auth.js'
import { guestCartLifetimeMs } from '../services/cart.js'

const name = authSettings.cookieOptions.secure ? '__Host-vivaderma-cart' : 'vivaderma-cart'

export function guestCartToken(req: Request) {
  const entry = req.headers.cookie?.split(';').map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(name + '='))
  const token = entry?.slice(name.length + 1)
  return token && /^[0-9a-f]{64}$/.test(token) ? token : undefined
}

export function issueGuestCartToken(res: Response) {
  const token = randomBytes(32).toString('hex')
  res.cookie(name, token, { ...authSettings.cookieOptions, maxAge: guestCartLifetimeMs })
  return token
}

export function clearGuestCartToken(res: Response) {
  res.clearCookie(name, authSettings.cookieOptions)
}
