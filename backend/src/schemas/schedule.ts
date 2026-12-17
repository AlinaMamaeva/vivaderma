import { z } from 'zod'

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const interval = z.strictObject({ start: clock, end: clock }).refine(({ start, end }) => start < end)
const workingDay = z.array(interval).max(8).transform((items) => items.slice().sort((a, b) => a.start.localeCompare(b.start)))
  .refine((items) => items.every((entry, index) => index === 0 || items[index - 1].end <= entry.start), 'Working intervals must not overlap')
const exception = z.strictObject({
  from: z.iso.date(),
  to: z.iso.date(),
  interval: interval.nullable(),
  label: z.string().trim().max(120).refine((value) => !value.includes('\0')),
}).refine(({ from, to }) => from <= to, 'The end date must be on or after the start date')

export const scheduleInput = z.strictObject({
  weekly: z.array(workingDay).length(7),
  exceptions: z.array(exception).max(500),
  slotMinutes: z.number().int().min(5).max(120),
  minAdvanceMinutes: z.number().int().min(0).max(259200),
  maxBookingDays: z.number().int().min(1).max(180),
})

export type ScheduleInput = z.infer<typeof scheduleInput>
export type Schedule = ScheduleInput & { timeZone: string }
