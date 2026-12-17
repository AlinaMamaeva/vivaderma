import { z } from 'zod'

export const maxCartQuantity = 99
export const maxCartItems = 100
const quantity = z.number().int().min(1).max(maxCartQuantity)
export const cartAdd = z.strictObject({ productId: z.uuid(), quantity })
export const cartUpdate = z.strictObject({ quantity })
