import { rateLimit, ipIdentity, cartIdentity } from '../middleware/rate-limit.js'
import { Router, json, raw } from 'express'
import { z } from 'zod'
import { stripeClient, stripeConfiguration } from '../config/stripe.js'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { submitOrder } from '../schemas/orders.js'
import { shopId } from '../schemas/shop.js'
import { prisma } from '../config/database.js'
import { whereCartOwner } from '../services/cart.js'
import { authorizePaymentOrder, guestAccess } from '../services/orders.js'
import { cancelStripeCheckout, loadPayment, paymentStatus, resumeStripeSession, startStripeCheckout } from '../services/stripe-payments.js'
import { paymentPreview } from '../config/environment.js'
import { sendStripeRefund, requestStripeRefund } from '../services/stripe-refunds.js'
import { handleStripeEvent } from '../services/stripe-webhooks.js'
import { resolveCartOwner } from './cart.js'

export const stripeRouter = Router()
export const adminStripeRouter = Router()
const limit = rateLimit('checkoutIp', ipIdentity)
const update = [requireTrustedOrigin, limit, json({ limit: '8kb' })]

stripeRouter.post('/webhook', raw({ type: 'application/json', limit: '512kb' }), async (req, res) => {
  const signature = req.get('Stripe-Signature')
  if (!signature || !Buffer.isBuffer(req.body)) throw new HttpError(400, 'INVALID_WEBHOOK', 'Invalid Stripe webhook.')
  const stripe = stripeClient()
  let event
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, stripeConfiguration().secret)
  } catch {
    throw new HttpError(400, 'INVALID_WEBHOOK', 'Invalid Stripe webhook signature.')
  }
  try {
    await handleStripeEvent(event)
  } catch {
    throw new HttpError(503, 'STRIPE_RETRY', 'Stripe event processing is temporarily unavailable.')
  }
  res.status(200).json({ received: true })
})

stripeRouter.post('/sessions', ...update, resolveCartOwner, rateLimit('paymentWrite', cartIdentity), async (req, res) => {
  res.status(201).json(await startStripeCheckout(res.locals.owner, submitOrder.parse(req.body)))
})

const accessCode = z.string().regex(/^[a-f0-9]{64}$/).optional()
stripeRouter.get('/pending', limit, resolveCartOwner, rateLimit('paymentRead', cartIdentity), async (_req, res) => {
  const owner = res.locals.owner
  const cart = await prisma.cart.findUnique({ where: whereCartOwner(owner), select: { id: true } })
  const order = cart && await prisma.order.findFirst({
    where: { activeCartId: cart.id, status: 'PENDING_PAYMENT', payment: { isNot: null } },
    select: { id: true, number: true },
  })
  res.json(order ? { ...order, guestToken: guestAccess(owner, order.id) } : null)
})

stripeRouter.get('/orders/:id', limit, resolveCartOwner, rateLimit('paymentRead', cartIdentity), async (req, res) => {
  const id = shopId.parse(req.params.id)
  await authorizePaymentOrder(id, res.locals.owner, accessCode.parse(req.get('X-Order-Access')))
  res.json(await paymentStatus(id))
})

stripeRouter.post('/orders/:id/resume', ...update, resolveCartOwner, rateLimit('paymentWrite', cartIdentity), async (req, res) => {
  const id = shopId.parse(req.params.id)
  await authorizePaymentOrder(id, res.locals.owner, accessCode.parse(req.get('X-Order-Access')))
  const payment = await loadPayment(id)
  if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.')
  try {
    res.json({ url: await resumeStripeSession(payment, stripeConfiguration().enabled) })
  } catch {
    throw new HttpError(503, 'STRIPE_RETRY', 'Could not reopen payment. Try checking its status again shortly.')
  }
})

stripeRouter.post('/orders/:id/cancel', ...update, resolveCartOwner, rateLimit('paymentWrite', cartIdentity), async (req, res) => {
  const id = shopId.parse(req.params.id)
  await authorizePaymentOrder(id, res.locals.owner, accessCode.parse(req.get('X-Order-Access')))
  const payment = await loadPayment(id)
  if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.')
  try {
    await cancelStripeCheckout(payment, 'Customer cancelled unpaid Stripe checkout')
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(503, 'STRIPE_RETRY', 'Stripe could not confirm the cancellation. Try again shortly.')
  }
  res.sendStatus(204)
})

const refundRequest = z.strictObject({
  cents: z.number().int().min(1).max(99999999),
  reason: z.string().trim().min(1).max(250).refine((value) => !value.includes('\0')),
  requestKey: z.uuid(),
})
adminStripeRouter.post('/orders/:id/refunds', ...update, rateLimit('paymentWrite'), async (req, res) => {
  const result = await requestStripeRefund(shopId.parse(req.params.id), res.locals.user.id, refundRequest.parse(req.body), res.locals.sessionId)
  if (paymentPreview) await sendStripeRefund(result.id)
  res.status(202).json(result)
})
