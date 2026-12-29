import { rateLimit, ipIdentity } from '../middleware/rate-limit.js'
import { smsWebhookRouter } from './sms.js'
import { Router } from 'express'
import { hostedAI, hostedStoreAdmin, hostedCare, claudeScribe, assistantPreview, paymentPreview, shopPreview, messagingPreview, photoPreview, clinicalPreview, bookingPreview, environment } from '../config/environment.js'
import { inAppNotificationsRouter } from './patient-messaging.js'
import { accountRouter } from './account.js'
import { adminRouter } from './admin.js'
import { authRouter } from './auth.js'
import { publicCatalogRouter } from './clinic-management.js'
import { stripeRouter } from './stripe.js'
import { checkoutRouter, customerOrdersRouter } from './orders.js'
import { cartRouter } from './cart.js'
import { publicShopRouter } from './shop.js'
import { appointmentsRouter } from './appointments.js'
import { callbacksRouter } from './callbacks.js'
import { contactRouter } from './contact.js'
import { getHealth } from '../controllers/health.js'
import { live, ready, internalHealth } from '../controllers/operations.js'

// Keep the existing controllers, per-route throttles, CSRF, staff gates and audit.
const bookingRouter = Router()
const bookingEndpoints = new Set([
  'GET /treatments', 'GET /clinic/hours', 'GET /appointments/availability', 'POST /appointments',
  'POST /auth/register', 'POST /auth/register/verify', 'POST /auth/register/complete',
  'GET /auth/me', 'POST /auth/login', 'POST /auth/logout',
  'POST /auth/staff/verify', 'POST /auth/staff/activity', 'POST /auth/staff/step', 'POST /auth/staff/codes',
  'GET /auth/security/settings', 'POST /auth/security/password', 'DELETE /auth/security/sessions',
  'POST /auth/security/forgot-password', 'POST /auth/security/reset-password',
  'POST /auth/security/resend-verification', 'POST /auth/security/verify-email',
  'GET /admin/settings/schedule', 'POST /admin/settings/schedule/preview', 'PUT /admin/settings/schedule',
  'GET /account/profile', 'PATCH /account/profile', 'GET /account/appointments', 'GET /admin/appointments',
])
const bookingDetails = [
  /^GET \/treatments\/[a-z0-9-]+\/image$/i,
  /^DELETE \/auth\/security\/sessions\/[a-f0-9-]{36}$/i,
  /^GET \/admin\/appointments\/[a-f0-9-]{36}(\/schedule)?$/i,
  /^PATCH \/admin\/appointments\/[a-f0-9-]{36}\/(schedule|status)$/i,
]
// Only these additional method/path pairs reach the original staff and patient gates.
if (clinicalPreview) {
  bookingEndpoints.add('GET /auth/security/invitations')
  bookingEndpoints.add('POST /auth/security/invitations/accept')
  bookingDetails.push(/^POST \/auth\/security\/invitations\/[a-f0-9-]{36}\/code$/i)
  for (const endpoint of ['GET /account/visits', 'GET /account/care-plans', 'GET /account/routine',
    'GET /admin/patients', 'POST /admin/patients']) bookingEndpoints.add(endpoint)
  bookingDetails.push(
    /^(GET|PATCH) \/admin\/patients\/[a-f0-9-]{36}$/i,
    /^GET \/admin\/patients\/[a-f0-9-]{36}\/(overview|appointments|routine-progress)$/i,
    /^(GET|POST) \/admin\/patients\/[a-f0-9-]{36}\/(visits|care-plans|invitations)$/i,
    /^PATCH \/admin\/patients\/[a-f0-9-]{36}\/(visits|care-plans)\/[a-f0-9-]{36}$/i,
    /^POST \/admin\/patients\/[a-f0-9-]{36}\/(visits|care-plans)\/[a-f0-9-]{36}\/publish$/i,
    /^POST \/admin\/patients\/[a-f0-9-]{36}\/visits\/[a-f0-9-]{36}\/correction$/i,
    /^DELETE \/admin\/patients\/[a-f0-9-]{36}\/invitations\/[a-f0-9-]{36}$/i,
    /^POST \/admin\/patients\/[a-f0-9-]{36}\/invitations\/[a-f0-9-]{36}\/link$/i,
    /^PUT \/account\/routine\/\d{4}-\d{2}-\d{2}\/(feedback|steps\/[a-f0-9-]{36})$/i,
  )
}
if (photoPreview) {
  bookingDetails.push(
    /^GET \/account\/(photos|photo-submissions)(\/[a-f0-9-]{36}\/content)?$/i,
    /^POST \/account\/photo-submissions$/i,
    /^GET \/admin\/patients\/[a-f0-9-]{36}\/(photos|photo-submissions)(\/[a-f0-9-]{36}\/content)?$/i,
    /^POST \/admin\/patients\/[a-f0-9-]{36}\/photos(\/[a-f0-9-]{36}\/publish)?$/i,
    /^POST \/admin\/patients\/[a-f0-9-]{36}\/photo-submissions\/[a-f0-9-]{36}\/(review|add-to-timeline)$/i,
  )
}
if (messagingPreview) {
  for (const key of [
    'GET /account/messages/conversation', 'POST /account/messages/verify-code',
    'GET /admin/patient-messages/patients', 'GET /admin/patient-messages/conversations',
    'GET /notifications', 'POST /notifications/read-all',
    'GET /account/sms', 'PUT /account/sms', 'POST /account/sms/verification', 'POST /account/sms/verification/check',
    'GET /admin/sms', 'GET /admin/sms/settings', 'PUT /admin/sms/settings', 'GET /admin/settings/schedule',
    'POST /admin/sms/trigger',
  ]) bookingEndpoints.add(key)
  bookingDetails.push(
    /^GET \/admin\/patient-messages\/patients\/[a-f0-9-]{36}$/i,
    /^POST \/admin\/patient-messages\/patients\/[a-f0-9-]{36}\/(conversation|verify)$/i,
    /^GET \/(admin\/patient-messages|account\/messages)\/conversations\/[a-f0-9-]{36}$/i,
    /^POST \/(admin\/patient-messages|account\/messages)\/conversations\/[a-f0-9-]{36}\/(messages|read)$/i,
    /^POST \/notifications\/[a-f0-9-]{36}\/read$/i,
    /^GET \/admin\/sms\/preview\/[a-f0-9-]{36}$/i,
    /^POST \/admin\/sms\/[a-f0-9-]{36}\/retry$/i,
  )
}
if (hostedAI.text || hostedAI.voice) {
  bookingEndpoints.add('GET /admin/writing')
  bookingEndpoints.add('PATCH /admin/writing/settings')
}
if (hostedAI.voice) {
  bookingEndpoints.add('GET /admin/writing/voice')
  bookingEndpoints.add('POST /admin/writing/voice')
}
if (assistantPreview || hostedAI.text) {
  bookingEndpoints.add('GET /admin/writing')
  bookingEndpoints.add('POST /admin/writing/suggestions')
  if (assistantPreview) bookingEndpoints.add('POST /admin/writing/scribe')
}
if (assistantPreview) {
  bookingDetails.push(/^(GET|POST) \/admin\/patient-messages\/conversations\/[a-f0-9-]{36}\/voice$/)
}
if (paymentPreview) {
  for (const key of ['GET /checkout/options', 'POST /checkout/review', 'GET /stripe/pending',
    'POST /stripe/sessions', 'GET /admin/settings/shipping', 'PUT /admin/settings/shipping']) bookingEndpoints.add(key)
  bookingDetails.push(/^GET \/stripe\/orders\/[a-f0-9-]{36}$/,
    /^POST \/stripe\/orders\/[a-f0-9-]{36}\/(resume|cancel)$/,
    /^POST \/admin\/orders\/[a-f0-9-]{36}\/refunds$/)
}
if (hostedStoreAdmin || shopPreview) {
  bookingDetails.push(
    /^(GET|POST) \/admin\/shop\/(categories|products)$/,
    /^PUT \/admin\/shop\/categories\/[a-f0-9-]{36}$/,
    /^GET \/admin\/shop\/images\/[a-f0-9-]{36}$/,
    /^(GET|PUT|DELETE) \/admin\/shop\/products\/[a-f0-9-]{36}$/,
    /^POST \/admin\/shop\/products\/[a-f0-9-]{36}\/(archive|images|inventory)$/,
    /^GET \/admin\/shop\/products\/[a-f0-9-]{36}\/inventory$/,
    /^(PUT|DELETE) \/admin\/shop\/products\/[a-f0-9-]{36}\/images\/(order|[a-f0-9-]{36})$/,
  )
}
if (hostedStoreAdmin) {
  bookingEndpoints.add('GET /admin/settings/shipping')
  bookingEndpoints.add('PUT /admin/settings/shipping')
}
if (shopPreview) {
  bookingDetails.push(
    /^GET \/shop\/(categories|products|products\/[a-z0-9-]+|images\/[a-f0-9-]{36})$/,
    /^(GET|DELETE) \/cart$/, /^POST \/cart\/items$/, /^(PUT|DELETE) \/cart\/items\/[a-f0-9-]{36}$/,
    /^GET \/(admin\/)?orders(\/[a-f0-9-]{36})?$/,
    /^PATCH \/admin\/orders\/[a-f0-9-]{36}\/status$/,
  )
}
bookingRouter.use((req, res, next) => {
  const key = req.method + ' ' + req.path
  if (hostedCare && /^\/(admin|account)\/sms(\/|$)/i.test(req.path)) return void res.sendStatus(404)
  if (bookingEndpoints.has(key) || bookingDetails.some(pattern => pattern.test(key))) return next()
  res.sendStatus(404)
})
if (shopPreview) {
  if (paymentPreview) {
    bookingRouter.use('/checkout', checkoutRouter)
    bookingRouter.use('/stripe', stripeRouter)
  }
  bookingRouter.use('/shop', publicShopRouter)
  bookingRouter.use('/cart', cartRouter)
  bookingRouter.use('/orders', rateLimit('protectedIp', ipIdentity), customerOrdersRouter)
}
if (messagingPreview) bookingRouter.use('/notifications', rateLimit('protectedIp', ipIdentity), inAppNotificationsRouter)
bookingRouter.use('/', publicCatalogRouter)
bookingRouter.use('/appointments', appointmentsRouter)
bookingRouter.use('/auth', authRouter)
bookingRouter.use('/admin', rateLimit('protectedIp', ipIdentity), adminRouter)
bookingRouter.use('/account', rateLimit('protectedIp', ipIdentity), accountRouter)

export const apiRouter = Router()
apiRouter.get('/health', getHealth)
apiRouter.get('/live', live)
apiRouter.get('/ready', ready)
apiRouter.get('/operations/health', internalHealth)
// A public release has an explicit read-only catalog surface. Private and
// financial routers are never mounted, even for previously authenticated users.
apiRouter.get('/site-mode', (_req, res) => { res.json({ ...(hostedAI.text || hostedAI.voice ? { hostedAI } : {}), ...(hostedStoreAdmin ? { storeAdmin: true } : {}), ...(hostedCare ? { clientSkincare: true } : {}), ...(claudeScribe ? { claudeScribe: true } : {}), ...(assistantPreview ? { assistantPreview: true } : {}), ...(paymentPreview ? { paymentPreview: true } : {}), ...(shopPreview ? { shopPreview: true } : {}), ...(messagingPreview ? { messagingPreview: true } : {}), ...(photoPreview ? { photoPreview: true } : {}), ...(clinicalPreview ? { clinicalPreview: true } : {}), ...(bookingPreview ? { bookingPreview: true } : {}), ...(environment.STAFF_PORTAL_ONLY === 'true' ? { staffOnly: true } : {}), publicOnly: environment.PUBLIC_RELEASE_ONLY === 'true' }) })
if (environment.STAFF_PORTAL_ONLY === 'true') {
  const allowed = new Set([
    'GET /me', 'GET /security/settings', 'POST /login', 'POST /logout',
    'POST /staff/verify', 'POST /staff/activity', 'POST /staff/step', 'POST /staff/codes',
    'POST /security/password', 'DELETE /security/sessions',
  ])
  apiRouter.use('/auth', (req, res, next) => {
    if (allowed.has(req.method + ' ' + req.path) ||
        (req.method === 'DELETE' && /^\/security\/sessions\/[a-f0-9-]{36}$/i.test(req.path))) return next()
    res.sendStatus(404)
  }, authRouter)
} else if (bookingPreview) {
  apiRouter.use(bookingRouter)
} else {
  apiRouter.use('/', publicCatalogRouter)
  apiRouter.use('/shop', publicShopRouter)

  if (environment.PUBLIC_RELEASE_ONLY !== 'true') {
    apiRouter.use('/callbacks', callbacksRouter)
    apiRouter.use('/contact', contactRouter)
    apiRouter.use('/appointments', appointmentsRouter)
    apiRouter.use('/cart', cartRouter)
    apiRouter.use('/checkout', checkoutRouter)
    apiRouter.use('/stripe', stripeRouter)
    apiRouter.use('/orders', rateLimit('protectedIp', ipIdentity), customerOrdersRouter)
    apiRouter.use('/auth', authRouter)
    apiRouter.use('/admin', rateLimit('protectedIp', ipIdentity), adminRouter)
    apiRouter.use('/account', rateLimit('protectedIp', ipIdentity), accountRouter)
    apiRouter.use('/notifications', rateLimit('protectedIp', ipIdentity), inAppNotificationsRouter)
    apiRouter.use('/sms/twilio', smsWebhookRouter)
  }
}
