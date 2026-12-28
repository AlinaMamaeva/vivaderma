import { prisma } from '../config/database.js'
import { storeDefaults } from './store-delivery.js'
import { environment, hostedStoreAdmin } from '../config/environment.js'
import { Prisma } from '../generated/prisma/client.js'
import { shippingDraft, type ShippingDraft } from '../schemas/orders.js'

const settingsId = '10000000-0000-4000-8000-000000000020'

export function developmentCheckout() {
  return environment.PUBLIC_RELEASE_ONLY !== 'true' && ['development', 'test'].includes(process.env.NODE_ENV ?? '') && environment.DEV_CHECKOUT_ENABLED === 'true'
}

export function taxFor(subtotal: number, shipping: number) {
  return developmentCheckout() && environment.DEV_TAX_BPS !== undefined
    ? Math.round((subtotal + shipping) * environment.DEV_TAX_BPS / 10000) : null
}

export async function shippingSettings(db: Prisma.TransactionClient = prisma): Promise<ShippingDraft> {
  const settings = await db.shippingSettings.findUnique({ where: { id: settingsId }, omit: { id: true } })
  return settings ? shippingDraft.parse(settings) : hostedStoreAdmin ? storeDefaults() : {
    shippingEnabled: false, pickupEnabled: false, flatRateCents: null, freeThresholdCents: null,
    regions: [], pickupAddress: null, pickupInstructions: '',
  }
}

export async function saveShippingSettings(input: ShippingDraft, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const data = { ...input, pickupAddress: input.pickupAddress ?? Prisma.DbNull }
    await tx.shippingSettings.upsert({ where: { id: settingsId }, create: { id: settingsId, ...data }, update: data })
    await tx.adminStatusChange.create({ data: {
      resource: 'SHIPPING_SETTINGS', recordId: settingsId, adminId, previousStatus: 'EXISTING', nextStatus: 'UPDATED', changedFields: Object.keys(input),
    } })
    return input
  })
}
