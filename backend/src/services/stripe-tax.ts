import type Stripe from 'stripe'
import { stripeClient, stripeConfiguration } from '../config/stripe.js'
import { HttpError } from '../middleware/errors.js'
import type { CheckoutDraft, ShippingDraft } from '../schemas/orders.js'

type Address = NonNullable<CheckoutDraft['address']>
export type TaxQuote = { id: string; cents: number }
type TaxLine = { productId: string; lineTotalCents: number; quantity: number; taxCode: string | null }
function stripeAddress(address: Address): Stripe.Tax.CalculationCreateParams.CustomerDetails.Address {
  return {
    line1: address.street, ...(address.apartment ? { line2: address.apartment } : {}),
    city: address.city, state: address.state, postal_code: address.zip, country: 'US',
  }
}

export async function calculateStripeTax(input: CheckoutDraft, pickupAddress: ShippingDraft['pickupAddress'], lines: TaxLine[], subtotal: number, shipping: number) {
  const config = stripeConfiguration()
  if (!config.enabled || !config.taxCode) throw new HttpError(503, 'STRIPE_TAX_UNAVAILABLE', 'Payment and tax configuration is incomplete.')
  const location = input.address ?? pickupAddress
  if (!location) throw new HttpError(409, 'TAX_ADDRESS_REQUIRED', 'A valid delivery or pickup address is required.')
  try {
    const stripe = stripeClient()
    const [settings, registrations] = await Promise.all([stripe.tax.settings.retrieve(), stripe.tax.registrations.list({ status: 'active', limit: 1 })])
    const office = settings.head_office?.address
    if (settings.status !== 'active' || !office?.line1 || !office.city || !office.postal_code || office.country !== 'US' || !office.state || !registrations.data.length) {
      throw new HttpError(503, 'STRIPE_TAX_UNAVAILABLE', 'Tax registration or business address is incomplete.')
    }
    const origin = input.method === 'PICKUP' ? stripeAddress(location) : {
      line1: office.line1, ...(office.line2 ? { line2: office.line2 } : {}),
      city: office.city, state: office.state, postal_code: office.postal_code, country: office.country,
    }
    const result = await stripe.tax.calculations.create({
      currency: 'usd', customer_details: { address: stripeAddress(location), address_source: 'shipping' },
      ship_from_details: { address: origin },
      line_items: lines.map((line) => ({
        reference: line.productId, amount: line.lineTotalCents, quantity: line.quantity, tax_code: line.taxCode ?? config.taxCode, tax_behavior: 'exclusive',
      })),
      ...(shipping > 0 ? { shipping_cost: { amount: shipping, tax_behavior: 'exclusive' } } : {}),
    })
    if (!result.id || result.currency !== 'usd' || result.tax_amount_inclusive !== 0 || result.tax_amount_exclusive < 0
      || result.amount_total !== subtotal + shipping + result.tax_amount_exclusive
      || result.tax_breakdown.some((entry) => ['not_supported', 'not_available'].includes(entry.taxability_reason) || (config.live && entry.taxability_reason === 'not_collecting'))) {
      throw new HttpError(503, 'STRIPE_TAX_UNAVAILABLE', 'A verified tax total is unavailable.')
    }
    return { id: result.id, cents: result.tax_amount_exclusive }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(503, 'STRIPE_TAX_UNAVAILABLE', 'Tax could not be calculated. Verify the address or try again later.')
  }
}
