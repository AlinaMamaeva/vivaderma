import type { RequestHandler } from 'express'

// Bound waiting HTTP continuations as well as underlying dependency probes.
// A process-wide admission counter does not store caller identity.
function bounded(max: number) {
  let active = 0
  return (handler: RequestHandler): RequestHandler => async (req, res, next) => {
    if (active >= max) {
      res.status(503).json({ status: 'unavailable' })
      return
    }
    active++
    try { await handler(req, res, next) }
    finally { active-- }
  }
}
export const boundedPublicHealth = bounded(32)
export const boundedOperations = bounded(4)
