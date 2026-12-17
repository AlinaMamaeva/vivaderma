import { z } from 'zod'

export const contactSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().max(254).pipe(z.email()),
  subject: z.enum([
    'General Inquiry',
    'Treatment Questions',
    'Skincare Products',
    'Acne Program',
    'Other',
  ]),
  message: z.string().trim().min(1).max(2000),
})

export type ContactInput = z.infer<typeof contactSchema>
