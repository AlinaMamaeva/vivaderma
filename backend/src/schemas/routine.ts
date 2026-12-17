import { z } from 'zod'

export const routineDate = z.iso.date()
export const selectedRoutineDay = z.strictObject({ date: routineDate.optional() })
export const routineRange = z.strictObject({ from: routineDate.optional(), to: routineDate.optional() })
export const completionInput = z.strictObject({ completed: z.boolean() })
export const feedbackInput = z.strictObject({
  carePlanId: z.uuid(),
  text: z.string().trim().max(1000).refine((value) => !value.includes('\0')),
})
