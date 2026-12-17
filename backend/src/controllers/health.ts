import type { RequestHandler } from 'express'
import { checkHealth } from '../services/health.js'

export const getHealth: RequestHandler = async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json(await checkHealth())
}
