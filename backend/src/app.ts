import { isDraining, observeRequests } from './operations/metrics.js'
import { requestCorrelation } from './logging.js'
import cors from 'cors'
import express from 'express'
import { hostedAI, hostedStoreAdmin, hostedCare, hostedBooking, environment } from './config/environment.js'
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
if (hostedBooking || environment.STAFF_PORTAL_ONLY === 'true') {
  const root = process.cwd() + '/dist'
  app.use('/assets', express.static(root + '/assets', { index: false, redirect: false, cacheControl: false }))
  app.get('/favicon.ico', (_req, res) => res.sendFile('favicon.ico', { root }))
  const pages = ['/', '/login', '/admin', '/admin/security']
  if (hostedBooking) pages.push('/register', '/complete-registration', '/forgot-password', '/reset-password',
    '/verify-email', '/book-appointment', '/account', '/account/profile', '/account/security',
    '/account/appointments', '/admin/appointments', '/admin/settings', '/admin/settings/schedule')
  if (hostedAI.text || hostedAI.voice) pages.push('/admin/writing')
  if (hostedStoreAdmin) pages.push('/admin/shop', '/admin/settings/shipping')
  if (hostedCare) pages.push('/accept-invitation', '/account/messages', '/account/notifications',
    '/account/photos', '/account/treatment-history', '/account/skincare-routine', '/account/daily-routine',
    '/admin/notifications', '/admin/patient-messages', '/admin/patient-messages/:conversationId',
    '/admin/patients', '/admin/patients/:id', '/admin/patients/:id/:section')
  app.get(pages, (_req, res) => {
    if (hostedAI.voice) res.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()')
    res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:" + (hostedCare || hostedStoreAdmin ? " blob:" : "") + (hostedAI.voice ? "; media-src blob:" : "") + "; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    res.set('X-Robots-Tag', 'noindex, nofollow')
    res.sendFile('index.html', { root })
  })
}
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
