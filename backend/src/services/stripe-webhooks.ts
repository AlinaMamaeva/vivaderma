import type Stripe from 'stripe'
import { stripeClient, stripeConfiguration } from '../config/stripe.js'
import { prisma } from '../config/database.js'
import { processStripeDecline, processStripeSession } from './stripe-payments.js'
import { processStripeRefund } from './stripe-refunds.js'

export async function handleStripeEvent(event: Stripe.Event) {
  if (await prisma.processedStripeEvent.findUnique({ where: { id: event.id } })) return
  if (event.livemode !== stripeConfiguration().live) throw new Error('Unexpected Stripe event mode.')
  const stripe = stripeClient()
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.expired':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed': {
      const source = event.data.object
      if (source.metadata?.orderId) {
        const canonical = await stripe.checkout.sessions.retrieve(source.id)
        await processStripeSession(canonical, event.id, new Date(event.created * 1000))
      }
      break
    }
    case 'payment_intent.payment_failed':
      if (event.data.object.metadata?.orderId) await processStripeDecline(event.data.object.id, event.data.object.metadata.orderId, event.id)
      break
    case 'payment_intent.succeeded': {
      const intent = event.data.object
      if (!intent.metadata?.orderId) break
      const sessions = await stripe.checkout.sessions.list({ payment_intent: intent.id, limit: 10 })
      const session = sessions.data.find((item) => item.metadata?.orderId === intent.metadata.orderId)
      if (!session || session.status !== 'complete' || session.payment_status !== 'paid') throw new Error('Checkout completion is not visible yet.')
      await processStripeSession(session, event.id, new Date(event.created * 1000))
      break
    }
    case 'refund.created':
    case 'refund.updated':
    case 'refund.failed':
      await processStripeRefund(event.data.object.id, event.id)
      break
  }
  await prisma.processedStripeEvent.createMany({ data: { id: event.id, type: event.type }, skipDuplicates: true })
}
