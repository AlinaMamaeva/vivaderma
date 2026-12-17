import type { ProductImage } from './shop'
import { apiClient } from './client'

export const cartKey = ['cart']
export type CartItem = {
  productId: string
  name: string
  brand: string
  slug: string | null
  image: ProductImage | null
  quantity: number
  usableQuantity: number
  unitPriceCents: number | null
  totalCents: number
  priceChanged: boolean
  availability: 'available' | 'limited' | 'unavailable'
}
export type Cart = {
  items: CartItem[]
  count: number
  subtotalCents: number
  currency: 'USD'
  mergeAdjusted: boolean
}
export type CartChange = { kind: 'add' | 'update'; productId: string; quantity: number }
  | { kind: 'remove'; productId: string } | { kind: 'clear' }

function cartHeaders(identity?: string) {
  return { 'X-Cart-Identity': identity ?? 'guest' }
}

export async function fetchCart(signal: AbortSignal, identity?: string) {
  return (await apiClient.get<Cart>('/cart', { signal, headers: cartHeaders(identity) })).data
}

export async function changeCart(change: CartChange, identity?: string) {
  const config = { headers: cartHeaders(identity) }
  switch (change.kind) {
    case 'add': return (await apiClient.post<Cart>('/cart/items', { productId: change.productId, quantity: change.quantity }, config)).data
    case 'update': return (await apiClient.put<Cart>('/cart/items/' + change.productId, { quantity: change.quantity }, config)).data
    case 'remove': return (await apiClient.delete<Cart>('/cart/items/' + change.productId, config)).data
    case 'clear': return (await apiClient.delete<Cart>('/cart', config)).data
  }
}
