import { apiClient } from './client'
import type { CheckoutDraft, Method, OrderStatus, PaymentStatus, PaymentSummary } from './orders'

const key = (id: string) => 'vivaderma:guest-order:' + id

export function saveGuestOrderCode(id: string, code?: string) {
  if (code) {
    try { sessionStorage.setItem(key(id), code) } catch { /* The guest cart cookie still authorizes the order. */ }
  }
}

export function guestOrderCode(id: string) {
  try { return sessionStorage.getItem(key(id)) ?? '' } catch { return '' }
}

export type PaymentDetails = PaymentSummary & {
  needsReview: boolean
  expiresAt: string
  order: {
    id: string; number: string; status: OrderStatus; paymentStatus: PaymentStatus; method: Method
    subtotalCents: number; shippingCents: number; taxCents: number; totalCents: number
    items: { name: string; quantity: number; lineTotalCents: number }[]
  }
}
function headers(identity?: string, guest?: string) {
  return { 'X-Cart-Identity': identity ?? 'guest', ...(guest ? { 'X-Order-Access': guest } : {}) }
}

export async function startHostedCheckout(checkout: CheckoutDraft, reviewed: string, idempotencyKey: string, identity?: string) {
  return (await apiClient.post<{ id: string; url: string | null; guestToken?: string }>('/stripe/sessions',
    { checkout, reviewed, idempotencyKey }, { headers: headers(identity), timeout: 25_000 })).data
}

export async function getPayment(id: string, identity: string | undefined, code: string, signal: AbortSignal) {
  return (await apiClient.get<PaymentDetails>(`/stripe/orders/${id}`, { headers: headers(identity, code), signal })).data
}
export async function resumePayment(id: string, identity?: string, code?: string) {
  return (await apiClient.post<{ url: string | null }>(`/stripe/orders/${id}/resume`, {}, { headers: headers(identity, code), timeout: 25_000 })).data
}
export async function cancelPayment(id: string, identity?: string, code?: string) {
  await apiClient.post(`/stripe/orders/${id}/cancel`, {}, { headers: headers(identity, code), timeout: 25_000 })
}
export async function refundPayment(id: string, input: { cents: number; reason: string; requestKey: string }) {
  return (await apiClient.post<{ id: string }>(`/admin/orders/${id}/refunds`, input, { timeout: 25_000 })).data
}
export function redirectToStripe(url: string) {
  const parsed = new URL(url)
  if (parsed.origin !== 'https://checkout.stripe.com') throw new Error('Invalid payment redirect.')
  window.location.assign(parsed.toString())
}

export async function getPendingPayment(identity: string | undefined, signal: AbortSignal) {
  return (await apiClient.get<{ id: string; number: string; guestToken?: string } | null>('/stripe/pending', { signal, headers: headers(identity) })).data
}
