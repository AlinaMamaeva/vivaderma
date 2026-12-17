import { z } from 'zod'
import { environment } from './environment.js'

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).transform((value) => {
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
})

export const bookingSettings = z.object({
  timeZone: z.string().refine((value) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value })
      return !/^[+-]/.test(value)
    } catch {
      return false
    }
  }, 'Expected an IANA time zone').default('America/New_York'),
  days: z.string().regex(/^[0-6](?:,[0-6])*$/).transform((value) => new Set(value.split(',').map(Number))).prefault('2,3,4,5,6'),
  opens: time.prefault('10:00'),
  closes: time.prefault('17:00'),
}).refine(({ opens, closes }) => opens < closes, 'Closing time must be after opening time').parse({
  timeZone: environment.CLINIC_TIME_ZONE,
  days: environment.CLINIC_WORKDAYS,
  opens: environment.CLINIC_OPENS_AT,
  closes: environment.CLINIC_CLOSES_AT,
})
