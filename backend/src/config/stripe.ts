import Stripe from 'stripe'
import { environment } from './environment.js'
import { HttpError } from '../middleware/errors.js'

export function stripeConfiguration() {
  const key = environment.STRIPE_SECRET_KEY ?? ''
  const live = key.startsWith('sk_live_')
  const secret = environment.STRIPE_WEBHOOK_SECRET ?? ''
  let frontendOrigin: string | undefined
  try {
    const url = new URL(environment.STRIPE_FRONTEND_URL ?? '')
    const local = !live && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((local || url.protocol === 'https:') && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
      && environment.CORS_ORIGINS.includes(url.origin)) frontendOrigin = url.origin
  } catch { /* Missing or malformed return origin. */ }
  const configured = /^(sk_test_|sk_live_)[A-Za-z0-9_]+$/.test(key) && /^whsec_[A-Za-z0-9_]+$/.test(secret)
    && (!live || environment.STRIPE_LIVE_PAYMENTS_ENABLED === 'true')
  const taxCode = environment.STRIPE_TAX_ENABLED === 'true' && /^txcd_(?!00000000)\d{8}$/.test(environment.STRIPE_PRODUCT_TAX_CODE ?? '')
    ? environment.STRIPE_PRODUCT_TAX_CODE : undefined
  return {
    configured, live, secret, frontendOrigin, taxCode,
    enabled: configured && !!frontendOrigin && !!taxCode && environment.STRIPE_PAYMENTS_ENABLED === 'true',
  }
}

let client: Stripe | undefined
export function stripeClient() {
  if (!stripeConfiguration().configured) throw new HttpError(503, 'STRIPE_UNAVAILABLE', 'Payments are temporarily unavailable.')
  return client ??= new Stripe(environment.STRIPE_SECRET_KEY!, { maxNetworkRetries: 1, timeout: 8_000 })
}
