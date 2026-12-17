import { z } from 'zod'

export const callbackSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
  phone: z.string().trim().max(32).regex(/^\+?[\d(). -]+$/).refine((phone) => {
    const digits = phone.replace(/\D/g, '').length
    return digits >= 7 && digits <= 15
  }),
})

export type CallbackInput = z.infer<typeof callbackSchema>
