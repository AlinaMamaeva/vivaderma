import { Buffer } from 'node:buffer'
import { z } from 'zod'

const fullName = z.string().trim().min(1).max(120)
export const accountEmail = z.string().trim().toLowerCase().max(254).pipe(z.email())
export const accountPassword = z.string().max(72).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
  message: 'Password must not exceed 72 UTF-8 bytes.',
})

// Local operator account provisioning validates details separately from
// public registration proof.
export const adminSeedSchema = z.strictObject({
  fullName,
  email: accountEmail,
  password: accountPassword.pipe(z.string().min(12, 'Use at least 12 characters.')),
})

export const registrationRequestSchema = z.strictObject({ email: accountEmail, language: z.enum(['en', 'ru']).default('en') })
export const registrationToken = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
export const registrationVerifySchema = z.strictObject({ token: registrationToken })
export const registrationCompleteSchema = z.strictObject({
  fullName,
  token: registrationToken,
  password: accountPassword.pipe(z.string().min(12, 'Use at least 12 characters.')),
})

export const loginSchema = z.strictObject({
  email: accountEmail,
  password: accountPassword.pipe(z.string().min(1)),
})
