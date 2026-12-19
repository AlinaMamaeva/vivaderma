import type { RequestHandler } from 'express'
import { boundedPublicHealth } from '../operations/admission.js'
import { checkHealth } from '../services/health.js'

export const getHealth: RequestHandler = boundedPublicHealth(async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json(await checkHealth())
})
