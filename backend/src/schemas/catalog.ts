import { z } from 'zod'

const title = z.string().trim().min(1).max(120).refine((value) => !value.includes('\0'))
const details = z.string().trim().max(5000).refine((value) => !value.includes('\0'))
export const treatmentKey = z.string().min(1).max(64).regex(/^[a-z0-9-]+$/)
export const categoryKey = z.uuid()
export const categoryInput = z.strictObject({ name: title, acneProgram: z.boolean() })
export const treatmentInput = z.strictObject({
  name: title,
  categoryId: categoryKey.nullable(),
  summary: details.max(500),
  details,
  preparation: details.nullable(),
  aftercare: details.nullable(),
  priceCents: z.number().int().min(0).max(10_000_000).nullable(),
  duration: z.number().int().min(1).max(720),
  isActive: z.boolean(),
  displayOrder: z.number().int().min(0).max(10000),
})
export const catalogFilter = z.strictObject({ program: z.enum(['all', 'acne']).optional() })
export const treatmentFilters = z.strictObject({
  search: z.string().trim().max(120).optional(),
  categoryId: categoryKey.optional(),
  status: z.enum(['active', 'inactive']).optional(),
})

export type TreatmentInput = z.infer<typeof treatmentInput>
export type CategoryInput = z.infer<typeof categoryInput>
export type TreatmentFilters = z.infer<typeof treatmentFilters>
