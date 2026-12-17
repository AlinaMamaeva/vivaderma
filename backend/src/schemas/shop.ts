import { z } from 'zod'

const text = (limit: number) => z.string().trim().max(limit).refine((value) => !value.includes('\0'))
const title = text(120).min(1)
export const shopId = z.uuid()
export const productSlug = z.string().trim().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const productStatus = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED'])
const money = z.number().int().min(0).max(10000000)
const quantity = z.number().int().min(0).max(1000000)
export const categoryDraft = z.strictObject({ name: title })
export const productDraft = z.strictObject({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_.-]{0,63}$/),
  slug: productSlug, name: title, brand: title, categoryId: shopId, summary: text(500),
  description: text(5000), ingredients: text(5000), usage: text(5000), precautions: text(5000), size: text(120),
  priceCents: money, comparisonCents: money.nullable(), stock: quantity, lowStockThreshold: quantity,
  expectedStockVersion: z.number().int().min(0).max(2147483647).optional(), stockReason: text(250).min(1).optional(),
  stripeTaxCode: z.string().trim().regex(/^txcd_(?!00000000)\d{8}$/).nullable().optional(),
  featured: z.boolean(), status: productStatus, displayOrder: quantity,
}).refine(({ comparisonCents, priceCents }) => comparisonCents === null || comparisonCents > priceCents, {
  path: ['comparisonCents'], message: 'Comparison price must exceed the regular price.',
})

const listing = {
  search: text(120).optional(),
  categoryId: shopId.optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
}
export const adminShopFilters = z.strictObject({
  ...listing, status: productStatus.optional(), stock: z.enum(['in', 'low', 'out']).optional(),
})
export const publicShopFilters = z.strictObject({
  ...listing, sort: z.enum(['display', 'newest', 'price-asc', 'price-desc']).default('display'),
})
export const imageOrder = z.strictObject({ ids: z.array(shopId).min(1).max(12).refine((ids) => new Set(ids).size === ids.length) })

export type ProductDraft = z.infer<typeof productDraft>
export type AdminShopFilters = z.infer<typeof adminShopFilters>
export type PublicShopFilters = z.infer<typeof publicShopFilters>

export const stockAdjustment = z.strictObject({ delta: z.number().int().min(-1000000).max(1000000).refine((delta) => delta !== 0), reason: text(250).min(1) })
export const inventoryPage = z.strictObject({ page: listing.page, limit: listing.limit })
