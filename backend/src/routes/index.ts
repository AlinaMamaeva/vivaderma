import { rateLimit, ipIdentity } from '../middleware/rate-limit.js'
import { smsWebhookRouter } from './sms.js'
import { Router } from 'express'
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

export const apiRouter = Router()
apiRouter.get('/health', getHealth)
apiRouter.get('/live', live)
apiRouter.get('/ready', ready)
apiRouter.get('/operations/health', internalHealth)
apiRouter.use('/callbacks', callbacksRouter)
apiRouter.use('/contact', contactRouter)
apiRouter.use('/', publicCatalogRouter)
apiRouter.use('/appointments', appointmentsRouter)
apiRouter.use('/shop', publicShopRouter)
apiRouter.use('/cart', cartRouter)
apiRouter.use('/checkout', checkoutRouter)
apiRouter.use('/stripe', stripeRouter)
apiRouter.use('/orders', rateLimit('protectedIp', ipIdentity), customerOrdersRouter)
apiRouter.use('/auth', authRouter)
apiRouter.use('/admin', rateLimit('protectedIp', ipIdentity), adminRouter)
apiRouter.use('/account', rateLimit('protectedIp', ipIdentity), accountRouter)
apiRouter.use('/notifications', rateLimit('protectedIp', ipIdentity), inAppNotificationsRouter)

apiRouter.use('/sms/twilio', smsWebhookRouter)
