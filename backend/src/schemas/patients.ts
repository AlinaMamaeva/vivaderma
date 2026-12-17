import { z } from 'zod'

const pagination = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
}
const fullName = z.string().trim().min(1).max(120)
const email = z.string().trim().toLowerCase().max(254).pipe(z.email())
const phone = z.string().trim().max(32).refine((value) => {
  if (!value) return true
  const digits = value.replace(/\D/g, '').length
  return /^\+?[\d(). -]+$/.test(value) && digits >= 7 && digits <= 15
}).transform((value) => value || null)

export const profileId = z.uuid()
export const patientListQuery = z.strictObject({
  ...pagination,
  search: z.string().trim().max(120).optional(),
  account: z.enum(['registered', 'without-account']).optional(),
})
export const adminHistoryQuery = z.strictObject(pagination)
export const patientHistoryQuery = z.strictObject({ ...pagination, period: z.enum(['upcoming', 'past']).default('upcoming'), record: profileId.optional() })
export const clinicProfileInput = z.strictObject({ fullName, email, phone })
export const patientProfileInput = z.strictObject({ fullName, phone })
export const adminProfileInput = z.strictObject({ fullName, email: email.optional(), phone })

export type PatientListQuery = z.infer<typeof patientListQuery>
export type HistoryQuery = z.infer<typeof adminHistoryQuery>
export type PatientHistoryQuery = z.infer<typeof patientHistoryQuery>
export type ClinicProfileInput = z.infer<typeof clinicProfileInput>
export type PatientProfileInput = z.infer<typeof patientProfileInput>
export type AdminProfileInput = z.infer<typeof adminProfileInput>
