import { z } from 'zod'

const treatmentId = z.string().trim().min(1).max(64).regex(/^[a-z0-9-]+$/)

export const availabilityQuerySchema = z.object({ treatmentId })

export const appointmentSchema = z.strictObject({
  treatmentId,
  date: z.iso.date(),
  startsAt: z.iso.datetime({ offset: true }),
  clientName: z.string().trim().min(1).max(120),
  email: z.string().trim().max(254).pipe(z.email()),
  phone: z.string().trim().max(32).regex(/^\+?[\d(). -]+$/).refine((phone) => {
    const digits = phone.replace(/\D/g, '').length
    return digits >= 7 && digits <= 15
  }),
})

export type AppointmentInput = z.infer<typeof appointmentSchema>
