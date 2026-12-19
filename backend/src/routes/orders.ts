import { rateLimit, ipIdentity, cartIdentity, authenticatedLimit } from '../middleware/rate-limit.js'
import { Router, json } from 'express'
import { requireAuth, requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { checkoutDraft, orderFilters, orderPage, orderTransition, shippingDraft, submitOrder } from '../schemas/orders.js'
import { shopId } from '../schemas/shop.js'
import { adminOrder, changeOrderStatus, checkoutOptions, confirmPaidOrder, createOrder, customerOrder, guestOrder, listAdminOrders, listCustomerOrders, reviewOrder } from '../services/orders.js'
import { developmentCheckout, saveShippingSettings, shippingSettings } from '../services/shipping.js'
import { cancelStripeCheckout, loadPayment } from '../services/stripe-payments.js'
import { resolveCartOwner } from './cart.js'
import { z } from 'zod'

export const checkoutRouter = Router()
export const adminOrdersRouter = Router()
export const customerOrdersRouter = Router()
const edit = [requireTrustedOrigin, json({ limit: '8kb' })]
const checkoutIp = rateLimit('checkoutIp', ipIdentity)

checkoutRouter.get('/options', checkoutIp, async (_req, res) => { res.json(await checkoutOptions()) })
checkoutRouter.post('/review', requireTrustedOrigin, checkoutIp, json({ limit: '8kb' }), resolveCartOwner, rateLimit('checkoutReview', cartIdentity), async (req, res) => {
  res.json(await reviewOrder(res.locals.owner, checkoutDraft.parse(req.body)))
})
checkoutRouter.post('/orders', requireTrustedOrigin, checkoutIp, json({ limit: '8kb' }), resolveCartOwner, rateLimit('checkoutOrder', cartIdentity), async (req, res) => {
  res.status(201).json(await createOrder(res.locals.owner, submitOrder.parse(req.body)))
})
checkoutRouter.get('/guest-orders/:id', rateLimit('guestLookup', ipIdentity), async (req, res) => {
  const token = z.string().regex(/^[a-f0-9]{64}$/).safeParse(req.get('X-Order-Access'))
  if (!token.success) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.')
  res.json(await guestOrder(shopId.parse(req.params.id), token.data))
})

customerOrdersRouter.use(requireAuth, authenticatedLimit)
customerOrdersRouter.get('/', async (req, res) => {
  const { page, limit, group } = z.strictObject({ ...orderPage, group: z.enum(['active', 'past']).optional() }).parse(req.query)
  res.json(await listCustomerOrders(res.locals.user.id, page, limit, group))
})
customerOrdersRouter.get('/:id', async (req, res) => {
  res.json(await customerOrder(shopId.parse(req.params.id), res.locals.user.id))
})

adminOrdersRouter.get('/orders', async (req, res) => {
  const page = await listAdminOrders(orderFilters.parse(req.query))
  res.json(res.locals.user.staffRole === 'SHOP_MANAGER'
    ? { ...page, items: page.items.map(item => ({ ...item, payment: null })) } : page)
})
adminOrdersRouter.get('/orders/:id', async (req, res) => {
  const order = await adminOrder(shopId.parse(req.params.id))
  if (res.locals.user.staffRole !== 'SHOP_MANAGER') return res.json(order)
  const history = order.history.map(({ id, status, payment, createdAt }) => ({ id, status, payment, createdAt }))
  return res.json({ ...order, payment: null, history })
})
adminOrdersRouter.patch('/orders/:id/status', ...edit, async (req, res) => {
  const id = shopId.parse(req.params.id)
  const input = orderTransition.parse(req.body)
  const payment = input.status === 'CANCELLED' ? await loadPayment(id) : null
  if (payment) await cancelStripeCheckout(payment, input.reason, res.locals.user.id)
  else await changeOrderStatus(id, input, res.locals.user.id)
  res.sendStatus(204)
})
adminOrdersRouter.post('/orders/:id/test-payment', requireTrustedOrigin, rateLimit('paymentWrite'), async (req, res) => {
  if (!developmentCheckout()) throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found.')
  await confirmPaidOrder(shopId.parse(req.params.id), res.locals.user.id)
  res.sendStatus(204)
})
adminOrdersRouter.get('/settings/shipping', async (_req, res) => { res.json(await shippingSettings()) })
adminOrdersRouter.put('/settings/shipping', ...edit, async (req, res) => {
  res.json(await saveShippingSettings(shippingDraft.parse(req.body), res.locals.user.id))
})
