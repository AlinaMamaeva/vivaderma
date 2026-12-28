import { states, type ShippingDraft } from '../schemas/orders.js'

export const pickupNotice = 'Pickup details will be provided directly by Viva Derma after your order is placed.'

export function storeDefaults(): ShippingDraft {
  return {
    shippingEnabled: true, flatRateCents: 799, freeThresholdCents: 20000,
    regions: states.filter(state => !['AK', 'HI', 'DC'].includes(state)),
    pickupEnabled: false, pickupAddress: null, pickupInstructions: '',
  }
}

export function pickupAvailable(settings: ShippingDraft) {
  return settings.pickupEnabled && settings.pickupAddress !== null
}

export function customerDelivery<T extends { method: string, address: unknown, pickupInstructions: string }>(row: T) {
  return row.method === 'PICKUP' ? { ...row, address: null, pickupInstructions: pickupNotice } : row
}
