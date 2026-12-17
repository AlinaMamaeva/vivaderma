import type { RequestHandler } from 'express'
import { HttpError } from './errors.js'

const maxRequests = 5
const windowMs = 60_000
const requestsByIp = new Map<string, number>()
let resetAt = 0

export const limitContactRequests: RequestHandler = (req, res, next) => {
  const now = Date.now()
  if (now >= resetAt) {
    requestsByIp.clear()
    resetAt = now + windowMs
  }

  const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown'
  const count = requestsByIp.get(ip) ?? 0
  if (count >= maxRequests) {
    res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000))
    next(new HttpError(429, 'CONTACT_RATE_LIMIT', 'Too many attempts. Please wait a minute and try again.'))
    return
  }

  requestsByIp.set(ip, count + 1)
  next()
}
