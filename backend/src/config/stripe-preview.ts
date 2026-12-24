import Stripe from 'stripe'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { paymentPreview } from './environment.js'

// Single-process synthetic ledger. Only opaque identifiers and cents survive restarts.
export function localStripe() {
  if (!paymentPreview || process.env.NODE_ENV !== 'test') throw new Error('Local payments disabled')
  const sdk = new Stripe('sk_test_fictional', { maxNetworkRetries: 0, httpClient: {
    getClientName: () => 'local-only',
    async makeRequest() { throw new Error('Network payments disabled') },
  } })
  const dir = 'data/mock-payments'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  function path(id: string) {
    if (!/^(cs_test|pi|re)_[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid fixture identifier')
    return dir + '/' + id
  }
  function retrieve(id: string) {
    return JSON.parse(readFileSync(path(id), 'utf8'))
  }
  function list(prefix: string, { payment_intent }: { payment_intent?: string }) {
    const data = readdirSync(dir).filter(id => id.startsWith(prefix) && !id.includes('.'))
      .map(retrieve).filter(row => !payment_intent || row.payment_intent === payment_intent)
    return Object.assign(Promise.resolve({ data }), { async *[Symbol.asyncIterator]() { yield* data } })
  }
  function store(row: { id: string } & Record<string, unknown>) {
    const key = path(row.id)
    if (!existsSync(key)) {
      const tmp = key + '.' + randomUUID()
      writeFileSync(tmp, JSON.stringify(row), { flag: 'wx', mode: 0o600 })
      renameSync(tmp, key)
    }
    return retrieve(row.id)
  }
  Object.assign(sdk.tax.settings, { retrieve: async () => ({ status: 'active', head_office: { address: {
    line1: '1 Example Lane', city: 'Example Town', state: 'NY', postal_code: '10001', country: 'US',
  } } }) })
  Object.assign(sdk.tax.registrations, { list: async () => ({ data: [{ id: 'mock' }] }) })
  Object.assign(sdk.tax.calculations, { create: async (p: Stripe.Tax.CalculationCreateParams) => {
    const base = p.line_items.reduce((sum, line) => sum + line.amount, p.shipping_cost?.amount ?? 0)
    const tax = Math.round(base * 750 / 10000)
    return { id: 'taxcalc_' + randomUUID(), currency: 'usd', tax_amount_inclusive: 0, tax_amount_exclusive: tax,
      amount_total: base + tax, tax_breakdown: [{ taxability_reason: 'standard_rated' }] }
  } })
  Object.assign(sdk.tax.transactions, {
    createFromCalculation: async ({ reference }: { reference: string }) => ({ id: 'mock_sale_' + reference }),
    createReversal: async ({ reference }: { reference: string }) => ({ id: 'mock_reversal_' + reference }),
  })
  Object.assign(sdk.checkout.sessions, {
    list: list.bind(null, 'cs_test_'),
    retrieve: async (id: string) => retrieve(id),
    create: async (p: Stripe.Checkout.SessionCreateParams) => {
      const orderId = p.client_reference_id
      if (!orderId || orderId !== p.metadata?.orderId || !p.line_items?.length) throw new Error('Invalid test checkout')
      const total = p.line_items.reduce((sum, line) => sum + (line.price_data?.unit_amount ?? 0) * (line.quantity ?? 0), 0)
      const common = { currency: 'usd', livemode: false, metadata: { orderId, integration: 'vivaderma-shop' } }
      const intent = store({ ...common, id: 'pi_' + orderId, status: 'succeeded', amount: total, amount_received: total })
      return store({ ...common, id: 'cs_test_' + orderId, mode: 'payment', client_reference_id: orderId,
        amount_total: total, payment_intent: intent.id, status: 'complete', payment_status: 'paid', url: null })
    },
  })
  Object.assign(sdk.paymentIntents, { retrieve: async (id: string) => retrieve(id) })
  Object.assign(sdk.refunds, {
    list: list.bind(null, 're_'),
    retrieve: async (id: string) => retrieve(id),
    create: async (p: Stripe.RefundCreateParams) => store({ id: 're_' + (p.metadata && p.metadata.refundId),
      payment_intent: p.payment_intent, amount: p.amount, currency: 'usd', status: 'succeeded', metadata: p.metadata }),
  })
  return sdk
}
