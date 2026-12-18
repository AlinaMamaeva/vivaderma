import { apiClient } from './client'

export const usStates = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
export const orderStatuses = ['PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'READY_FOR_PICKUP', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED'] as const
export const paymentStatuses = ['UNPAID', 'PAID', 'FAILED', 'REFUNDED'] as const
export type OrderStatus = typeof orderStatuses[number]
export type PaymentStatus = typeof paymentStatuses[number]
export type Method = 'SHIPPING' | 'PICKUP'
export type Address = { street: string; apartment: string; city: string; state: string; zip: string }
export type CheckoutDraft = { fullName: string; email: string; phone: string; instructions: string; method: Method; address: Address | null }
export type ShippingSettings = {
  shippingEnabled: boolean; pickupEnabled: boolean; flatRateCents: number | null; freeThresholdCents: number | null
  regions: string[]; pickupAddress: Address | null; pickupInstructions: string
}
type Line = { name: string; unitPriceCents: number; quantity: number; lineTotalCents: number }
export type CheckoutReview = {
  items: (Line & { productId: string; available: boolean; priceChanged: boolean })[]
  subtotalCents: number; shippingCents: number | null; taxCents: number | null; totalCents: number | null
  reviewed: string | null; blocked: string | null; pickup: { address: Address; instructions: string } | null
}
export type SubmittedOrder = { id: string; number: string; status: OrderStatus; expiresAt: string; guestToken?: string }
export type PaymentSummary = { amountCents: number; refundedCents: number; paidAt: string | null; state: 'CREATING' | 'OPEN' | 'PAID' | 'EXPIRED' | 'REVIEW' }
export type AdminPayment = PaymentSummary & {
  live: boolean; needsReview: boolean; stripeIntentId: string | null; stripeSessionId: string | null; stripeTaxSaleId: string | null
  events: { id: string; type: string; createdAt: string }[]
  refunds: { id: string; amountCents: number; reason: string; state: string; createdAt: string; stripeRefundId: string | null }[]
}
export type OrderSummary = Omit<SubmittedOrder, 'guestToken'> & {
  paymentStatus: PaymentStatus; payment: PaymentSummary | null; method: Method; totalCents: number; createdAt: string; tracking: string | null; carrier: string | null; items: Line[]
}
type AdminRow = Omit<OrderSummary, 'items'> & { fullName: string; email: string }
export type AdminOrder = AdminRow & {
  payment: AdminPayment | null
  items: (Line & { sku: string })[]; phone: string; instructions: string; pickupInstructions: string; address: Address | null
  subtotalCents: number; shippingCents: number; taxCents: number
  history: { id: string; status: OrderStatus; payment: PaymentStatus; reason: string; adminId: string | null; createdAt: string }[]
}
export const checkoutKey = ['checkout']
export const adminOrdersKey = ['admin', 'orders']
const goods = '/checkout'
const admin = '/admin/orders'
const headers = (identity?: string) => ({ 'X-Cart-Identity': identity ?? 'guest' })

export async function getCheckoutOptions(signal: AbortSignal) {
  return (await apiClient.get<Pick<ShippingSettings, 'shippingEnabled' | 'pickupEnabled' | 'flatRateCents' | 'freeThresholdCents'> & { development: boolean; stripe?: boolean }>(goods + '/options', { signal })).data
}
export async function reviewCheckout(data: CheckoutDraft, user?: string) {
  return (await apiClient.post<CheckoutReview>(goods + '/review', data, { headers: headers(user), timeout: 25000 })).data
}
export async function submitOrder(checkout: CheckoutDraft, reviewed: string, idempotencyKey: string, user?: string) {
  return (await apiClient.post<SubmittedOrder>(goods + '/orders', { checkout, reviewed, idempotencyKey }, { headers: headers(user) })).data
}
export async function getShippingSettings(signal: AbortSignal) {
  return (await apiClient.get<ShippingSettings>('/admin/settings/shipping', { signal })).data
}
export async function saveShippingSettings(settings: ShippingSettings) {
  await apiClient.put('/admin/settings/shipping', settings)
}
export async function getAdminOrders(params: Record<string, string | number | undefined>, signal: AbortSignal) {
  return (await apiClient.get<{ items: AdminRow[]; total: number; stats: { all: number; awaitingPayment: number; fulfillment: number; completed: number } }>(
    admin, { params, signal },
  )).data
}
export async function getAdminOrder(id: string, signal: AbortSignal) {
  return (await apiClient.get<AdminOrder>(admin + '/' + id, { signal })).data
}
export async function setOrderStatus(id: string, data: { status: OrderStatus; reason: string; carrier?: string; tracking?: string }) {
  await apiClient.patch(admin + '/' + id + '/status', data)
}
export type CustomerOrder = Omit<OrderSummary, 'items'> & {
  items: (Line & { product: { images: import('./shop').ProductImage[] } })[]
}
export type CustomerDetails = CustomerOrder & Pick<AdminOrder, 'subtotalCents' | 'shippingCents' | 'taxCents' | 'address' | 'pickupInstructions'>

export async function getMyOrder(id: string, signal: AbortSignal) {
  return (await apiClient.get<CustomerDetails>('/orders/' + encodeURIComponent(id), { signal })).data
}
export const ordersPageSize = 5

export async function getMyOrders(page: number, signal: AbortSignal, group?: 'active' | 'past') {
  return (await apiClient.get<{ items: CustomerOrder[]; total: number }>('/orders', { params: { page, limit: ordersPageSize, group }, signal })).data
}
