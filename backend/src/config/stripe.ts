import Stripe from 'stripe'
import { randomBytes } from 'node:crypto'
import { localStripe } from './stripe-preview.js'
import { paymentPreview, environment } from './environment.js'
import { HttpError } from '../middleware/errors.js'

const localSigning = paymentPreview ? randomBytes(32).toString('hex') : ''
export function stripeConfiguration() {
  if (paymentPreview) return {
    configured: true, live: false, secret: localSigning, frontendOrigin: environment.CORS_ORIGINS[0],
    taxCode: 'txcd_99999999', enabled: true,
  }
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
  const configured = environment.PUBLIC_RELEASE_ONLY !== 'true' && /^(sk_test_|sk_live_)[A-Za-z0-9_]+$/.test(key) && /^whsec_[A-Za-z0-9_]+$/.test(secret)
    && (!live || (environment.STRIPE_TEST_ONLY === 'false' && environment.STRIPE_LIVE_PAYMENTS_ENABLED === 'true'))
  const taxCode = environment.STRIPE_TAX_ENABLED === 'true' && /^txcd_(?!00000000)\d{8}$/.test(environment.STRIPE_PRODUCT_TAX_CODE ?? '')
    ? environment.STRIPE_PRODUCT_TAX_CODE : undefined
  return {
    configured, live, secret, frontendOrigin, taxCode,
    enabled: configured && !!frontendOrigin && !!taxCode && environment.STRIPE_PAYMENTS_ENABLED === 'true',
  }
}

// Stripe 23.3.0 retries a closed socket once even with maxNetworkRetries: 0.
// For writes, surface that ambiguous outcome to our durable reconciliation
// instead. Keep the original transport error as the cause for diagnostics.
export function createStripeHttpClient(): ReturnType<typeof Stripe.createNodeHttpClient> {
  const transport = Stripe.createNodeHttpClient()
  return {
    getClientName: () => transport.getClientName(),
    async makeRequest(host, port, path, method, headers, requestData, protocol, timeout) {
      try {
        return await transport.makeRequest(host, port, path, method, headers, requestData, protocol, timeout)
      } catch (error) {
        if (method !== 'GET' && method !== 'HEAD' && error instanceof Error && 'code' in error
          && (error.code === 'ECONNRESET' || error.code === 'EPIPE')) {
          throw new Error('Stripe write connection closed; outcome unresolved.', { cause: error })
        }
        throw error
      }
    },
  }
}

let client: Stripe | undefined
export function stripeClient() {
  if (!stripeConfiguration().configured) throw new HttpError(503, 'STRIPE_UNAVAILABLE', 'Payments are temporarily unavailable.')
  if (paymentPreview) return client ??= localStripe()
  return client ??= new Stripe(environment.STRIPE_SECRET_KEY!, { maxNetworkRetries: 0, timeout: 8_000, httpClient: createStripeHttpClient() })
}
