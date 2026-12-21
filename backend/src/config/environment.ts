import { fatal } from '../logging.js'
import { config } from 'dotenv'
import { environmentSchema } from '../schemas/environment.js'

config({ path: 'backend/.env', quiet: true })

// Express and the Prisma driver adapter have independent debug sinks that
// can include request URLs and raw parameters even with Prisma log: [].
if (process.env.DEBUG || process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE) {
  fatal('UNSAFE_DEBUG_CONFIGURATION')
}

const result = environmentSchema.safeParse(process.env)
if (!result.success) {
  const fields = result.error.issues.map(({ path }) => path.join('.'))
  throw new Error(`Invalid backend configuration. ${fields.join('; ')}`)
}

export const environment = result.data

// A public-only deployment must never start with enabled financial, clinical,
// test-mode or delivery providers. The API router also excludes private routes.
export const staffPortal = environment.STAFF_PORTAL_ONLY === 'true'
if (staffPortal) {
  const secrets = [environment.AUTH_JWT_SECRET, environment.RATE_LIMIT_SECRET, process.env.ADMIN_MFA_KEY]
  if (environment.PUBLIC_RELEASE_ONLY === 'true' || process.env.PRIVATE_PHOTO_WRITES !== 'paused' ||
      environment.AUTH_COOKIE_SECURE === 'false' || environment.CORS_ORIGINS.length !== 1 ||
      !environment.CORS_ORIGINS[0]?.startsWith('https://') ||
      secrets.some(key => !/^[a-f0-9]{64}$/i.test(key ?? '')) ||
      new Set(secrets.map(key => key?.toLowerCase())).size !== secrets.length) {
    throw new Error('Invalid staff portal configuration')
  }
}
if (staffPortal || environment.PUBLIC_RELEASE_ONLY === 'true') {
  const disabledProviders = [environment.SMS_PROVIDER, environment.ACCOUNT_EMAIL_PROVIDER,
    environment.WRITING_PROVIDER, environment.VOICE_PROVIDER].every(provider => provider === 'disabled')
  const disabledFlags = [environment.STRIPE_PAYMENTS_ENABLED, environment.STRIPE_LIVE_PAYMENTS_ENABLED,
    environment.STRIPE_TAX_ENABLED, environment.DEV_CHECKOUT_ENABLED, environment.SMS_ENABLED,
    environment.SMS_EXTERNAL_APPROVED, environment.ACCOUNT_EMAIL_APPROVED, environment.WRITING_CLINICAL_ENABLED,
    environment.WRITING_NONCLINICAL_ENABLED, environment.WRITING_EXTERNAL_APPROVED,
    environment.WRITING_PATIENT_DATA_APPROVED, environment.VOICE_EXTERNAL_APPROVED].every(flag => flag === 'false')
  const callbackApproved = process.env.CALLBACK_EMAIL_APPROVED === 'true' || process.env.CALLBACK_SMS_APPROVED === 'true'
  if (!disabledProviders || !disabledFlags || callbackApproved || environment.STRIPE_SECRET_KEY || environment.STRIPE_WEBHOOK_SECRET) {
    throw new Error('Public release requires disabled payment and external/mock provider settings.')
  }
}
