import { z } from 'zod'

const text = z.string().trim().max(3000).refine((value) => !value.includes('\0'))
const shortText = z.string().trim().min(1).max(120).refine((value) => !value.includes('\0'))

export const visitInput = z.strictObject({
  appointmentId: z.uuid().nullable(),
  visitDate: z.iso.date(),
  reason: text,
  skinAssessment: text,
  treatment: text,
  progress: text,
  recommendations: text,
  followUpDate: z.iso.date().nullable(),
  privateNote: text,
}).refine(({ followUpDate, visitDate }) => !followUpDate || followUpDate >= visitDate)

const stepInput = z.strictObject({
  product: shortText,
  instructions: text.min(1),
  amount: z.string().trim().max(80).refine((value) => !value.includes('\0')).nullable(),
  frequency: shortText,
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  repeatEveryDays: z.number().int().min(2).max(30).nullable().optional(),
}).refine(({ weekdays, repeatEveryDays }) => !repeatEveryDays || !weekdays?.length)
  .transform(({ weekdays, repeatEveryDays, ...step }) => {
    const daily = ['daily', 'every day', 'once daily', 'once a day'].includes(step.frequency.toLowerCase())
    const scheduledDays = weekdays ?? (daily && !repeatEveryDays ? [0, 1, 2, 3, 4, 5, 6] : [])
    return { ...step, weekdays: [...new Set(scheduledDays)].sort(), repeatEveryDays: repeatEveryDays ?? null }
  })
export const planInput = z.strictObject({
  title: shortText,
  visitRecordId: z.uuid().nullable(),
  instructions: text,
  precautions: text,
  morning: z.array(stepInput).max(12),
  evening: z.array(stepInput).max(12),
})

export const clinicalId = z.uuid()
export type VisitInput = z.infer<typeof visitInput>
export type PlanInput = z.infer<typeof planInput>
