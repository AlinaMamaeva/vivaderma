import { z } from 'zod'

export const states = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
const text = (length: number) => z.string().trim().max(length).refine((value) => !value.includes('\0'))
export const address = z.strictObject({
  street: text(120).min(1), apartment: text(60), city: text(80).min(1),
  state: z.string().refine((value) => states.includes(value), 'US state or DC required'),
  zip: z.string().trim().regex(/^\d{5}(?:-\d{4})?$/),
})
const method = z.enum(['SHIPPING', 'PICKUP'])
const baseCheckout = {
  fullName: text(120).min(2), email: z.email().max(254),
  phone: text(32).min(7).regex(/^[0-9+() .-]+$/).refine((value) => value.replace(/\D/g, '').length >= 7),
  instructions: text(500),
}
const delivery = (fields: typeof baseCheckout) => [
  z.strictObject({ ...fields, method: z.literal('SHIPPING'), address }),
  z.strictObject({ ...fields, method: z.literal('PICKUP'), address: z.null() }),
] as const
export const checkoutDraft = z.discriminatedUnion('method', delivery(baseCheckout))
export const submitOrder = z.strictObject({
  checkout: checkoutDraft, reviewed: z.string().regex(/^[a-f0-9]{64}$/), idempotencyKey: z.uuid(),
})
const amount = z.number().int().nonnegative().max(2147483647)
export const shippingDraft = z.strictObject({
  shippingEnabled: z.boolean(), pickupEnabled: z.boolean(), flatRateCents: amount.nullable(),
  freeThresholdCents: amount.nullable(), regions: z.array(z.string().refine((value) => states.includes(value))).max(51).transform((items) => [...new Set(items)]),
  pickupAddress: address.nullable(), pickupInstructions: text(500),
}).refine((value) => !value.shippingEnabled || (value.flatRateCents !== null && value.regions.length > 0), 'Set the shipping rate and regions before enabling shipping.')
  .refine((value) => !value.pickupEnabled || value.pickupAddress !== null, 'Set a pickup address before enabling pickup.')

const statuses = ['PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'READY_FOR_PICKUP', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED'] as const
export const orderPage = {
  page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(48).default(12),
}
export const orderFilters = z.strictObject({
  ...orderPage, search: text(120).optional(), status: z.union([z.enum(statuses), z.literal('FULFILLMENT')]).optional(), method: method.optional(),
  payment: z.enum(['UNPAID', 'PAID', 'FAILED', 'REFUNDED']).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
}).refine(({ from, to }) => !from || !to || from <= to, 'Invalid date range')
export const orderTransition = z.strictObject({
  status: z.enum(['PROCESSING', 'READY_FOR_PICKUP', 'SHIPPED', 'COMPLETED', 'CANCELLED']),
  reason: text(250).min(1), tracking: text(120).optional(), carrier: text(120).optional(),
}).refine(({ status, tracking, carrier }) => status !== 'SHIPPED' || (!!tracking && !!carrier), 'Enter a carrier and tracking number.')
export type CheckoutDraft = z.infer<typeof checkoutDraft>
export type OrderSubmission = z.infer<typeof submitOrder>
export type ShippingDraft = z.infer<typeof shippingDraft>
export type OrderFilters = z.infer<typeof orderFilters>
export type OrderTransition = z.infer<typeof orderTransition>
