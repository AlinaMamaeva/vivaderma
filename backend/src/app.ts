import { isDraining, observeRequests } from './operations/metrics.js'
import { requestCorrelation } from './logging.js'
import cors from 'cors'
import express from 'express'
import { environment } from './config/environment.js'
import { handleError, notFound } from './middleware/errors.js'
import { apiRouter } from './routes/index.js'

export const app = express()

app.disable('x-powered-by')
app.set('trust proxy', environment.TRUSTED_PROXY_CIDRS.length ? environment.TRUSTED_PROXY_CIDRS : false)
app.use(requestCorrelation)
app.use(observeRequests)
app.use((_req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  })
  next()
})
app.use(cors({
  origin: environment.CORS_ORIGINS,
  credentials: true,
  exposedHeaders: ['X-Step-Actor', 'Retry-After'],
}))
app.use('/api', (_req, res, next) => {
  if (isDraining() && !['/live', '/ready', '/health', '/operations/health'].includes(_req.path)) {
    res.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'The service is unavailable.' } })
    return
  }
  next()
})
app.use('/api', apiRouter)
app.use(notFound)
app.use(handleError)
