import { hostedAssistance } from './hosted-assistance.js'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { relative, resolve } from 'node:path'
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
export const hostedAI = hostedAssistance(environment, process.env.NODE_ENV === 'production')

// A public-only deployment must never start with enabled financial, clinical,
// test-mode or delivery providers. The API router also excludes private routes.
export const staffPortal = environment.STAFF_PORTAL_ONLY === 'true'
export const hostedBooking = environment.PATIENT_BOOKING_ONLY === 'true'
export const hostedCare = environment.CLIENT_SKINCARE_ENABLED === 'true'
export const hostedStoreAdmin = environment.STORE_ADMIN_ENABLED === 'true'
if (hostedStoreAdmin && (!hostedBooking || environment.PRODUCT_IMAGE_DIR !== '/var/data/vivaderma/products' ||
    environment.RELEASE_7_LOCAL === 'true' || environment.RELEASE_8_LOCAL === 'true' ||
    environment.STRIPE_TEST_ONLY !== 'true')) throw new Error('Invalid store management configuration')
if (hostedCare && (!hostedBooking || environment.PATIENT_PHOTO_DIR !== '/var/data/vivaderma/photos' ||
    !['paused', 'integrity-v1'].includes(process.env.PRIVATE_PHOTO_WRITES ?? '') ||
    environment.SMS_PROVIDER !== 'disabled' || environment.SMS_ENABLED !== 'false' ||
    environment.SMS_TWILIO_ACCOUNT_SID || environment.SMS_TWILIO_AUTH_TOKEN ||
    environment.RELEASE_3_LOCAL === 'true' || environment.RELEASE_4_LOCAL === 'true' ||
    environment.RELEASE_5_LOCAL === 'true' || environment.RELEASE_6_LOCAL === 'true' ||
    environment.RELEASE_7_LOCAL === 'true')) throw new Error('Invalid client portal configuration')
if (hostedBooking && (staffPortal || process.env.NODE_ENV !== 'production' ||
    environment.CORS_ORIGINS[0] !== 'https://portal.vivadermaclinic.com' ||
    environment.ACCOUNT_EMAIL_ORIGIN !== environment.CORS_ORIGINS[0] ||
    environment.AUTH_COOKIE_SECURE !== 'true' || environment.ACCOUNT_EMAIL_PROVIDER !== 'resend' ||
    environment.ACCOUNT_EMAIL_APPROVED !== 'true' || !environment.ACCOUNT_RESEND_API_KEY?.trim() ||
    environment.ACCOUNT_EMAIL_FROM !== 'noreply@mail.vivadermaclinic.com' || !environment.RESEND_DAILY_LIMIT ||
    (!hostedAI.voice && environment.OPENAI_API_KEY) || (!hostedAI.text && environment.ANTHROPIC_API_KEY) ||
    environment.SMS_WORKER_ENABLED === 'true' ||
    environment.DATABASE_POOL_MAX > 6 || environment.CLINIC_TIME_ZONE !== 'America/New_York' ||
    (!hostedCare && environment.PATIENT_PHOTO_DIR) || new URL(environment.DATABASE_URL).search !== '?sslmode=verify-full')) {
  throw new Error('Invalid patient booking portal configuration')
}
if (staffPortal || hostedBooking) {
  const secrets = [environment.AUTH_JWT_SECRET, environment.RATE_LIMIT_SECRET, process.env.ADMIN_MFA_KEY, ...(hostedBooking ? [environment.ACCOUNT_EMAIL_SECRET] : [])]
  if (environment.PUBLIC_RELEASE_ONLY === 'true' || (!hostedCare && process.env.PRIVATE_PHOTO_WRITES !== 'paused') ||
      environment.AUTH_COOKIE_SECURE === 'false' || environment.CORS_ORIGINS.length !== 1 ||
      !environment.CORS_ORIGINS[0]?.startsWith('https://') ||
      secrets.some(key => !/^[a-f0-9]{64}$/i.test(key ?? '')) ||
      new Set(secrets.map(key => key?.toLowerCase())).size !== secrets.length) {
    throw new Error('Invalid staff portal configuration')
  }
}
// Local rehearsal only. A production activation requires a separate reviewed mode.
export const shopPreview = environment.RELEASE_7_LOCAL === 'true'
export const paymentPreview = environment.RELEASE_8_LOCAL === 'true'
export const assistantPreview = environment.RELEASE_9_LOCAL === 'true'
if (assistantPreview && (!paymentPreview || environment.WRITING_PROVIDER !== 'mock' ||
    environment.VOICE_PROVIDER !== 'mock' || environment.WRITING_CLINICAL_ENABLED !== 'true' ||
    environment.WRITING_NONCLINICAL_ENABLED !== 'true')) {
  throw new Error('Assistant rehearsal requires the isolated preview and both mock providers')
}
if (paymentPreview && (!shopPreview || environment.STRIPE_FRONTEND_URL || environment.STRIPE_PRODUCT_TAX_CODE ||
    environment.DEV_TAX_BPS !== undefined)) {
  throw new Error('Payment rehearsal requires the isolated shop without payment configuration')
}
if (shopPreview && (environment.RELEASE_6_LOCAL === 'true' ||
    environment.PRODUCT_IMAGE_DIR !== resolve('data/release7-products'))) {
  throw new Error('Shop preview requires disposable product storage')
}
export const messagingPreview = hostedCare || shopPreview || environment.RELEASE_6_LOCAL === 'true'
if (!hostedCare && messagingPreview && (environment.RELEASE_5_LOCAL === 'true' || environment.SMS_PROVIDER !== 'mock' ||
    environment.SMS_ENABLED !== 'true' || environment.SMS_WEBSITE_URL !== environment.CORS_ORIGINS[0] ||
    environment.SMS_WEBHOOK_BASE_URL || environment.SMS_TWILIO_ACCOUNT_SID || environment.SMS_TWILIO_AUTH_TOKEN ||
    environment.SMS_TWILIO_MESSAGING_SERVICE_SID || environment.SMS_TWILIO_VERIFY_SERVICE_SID)) {
  throw new Error('Messaging preview requires local mock delivery')
}
export const photoPreview = messagingPreview || environment.RELEASE_5_LOCAL === 'true'
export const clinicalPreview = photoPreview || environment.RELEASE_4_LOCAL === 'true'
// Functional suites have individual directories. The combined preview retains its Release 7 data.
const localRelease = assistantPreview && process.cwd().endsWith('/release9') ? 'release9'
  : paymentPreview && process.cwd().endsWith('/release8') ? 'release8'
  : shopPreview ? 'release7' : messagingPreview ? 'release6' : photoPreview ? 'release5'
  : clinicalPreview ? 'release4' : 'release3'
if (photoPreview && !hostedCare) {
  const directory = relative(realpathSync(tmpdir()), process.cwd())
  if (!new RegExp('^vd-(functional|photos|combined)-[a-zA-Z0-9]{6}/' + localRelease + '$').test(directory) ||
      environment.RELEASE_4_LOCAL === 'true' ||
      environment.PATIENT_PHOTO_DIR !== resolve('data', localRelease + '-private') ||
      process.env.PRIVATE_PHOTO_WRITES !== 'integrity-v1') {
    throw new Error('Private photo preview requires disposable storage')
  }
}
const localBooking = (clinicalPreview && !hostedCare) || environment.RELEASE_3_LOCAL === 'true'
// Share the restricted router and UI contract. Local credentials remain test-only.
export const bookingPreview = hostedBooking || localBooking
if (localBooking) {
  const db = new URL(environment.DATABASE_URL)
  const origin = environment.CORS_ORIGINS[0]
  const keys = [environment.AUTH_JWT_SECRET, environment.RATE_LIMIT_SECRET, process.env.ADMIN_MFA_KEY, environment.ACCOUNT_EMAIL_SECRET]
  if (process.env.NODE_ENV !== 'test' || staffPortal || environment.PUBLIC_RELEASE_ONLY === 'true' ||
      environment.BACKEND_HOST !== '127.0.0.1' || db.hostname !== '127.0.0.1' || !db.port || db.port === '5432' ||
      db.search || db.hash || (clinicalPreview && environment.RELEASE_3_LOCAL === 'true') ||
      db.pathname !== '/functional_' + localRelease || environment.DATABASE_URL !== process.env.AUTH_TEST_DATABASE_URL ||
      (!photoPreview && (process.env.PRIVATE_PHOTO_WRITES !== 'paused' || environment.PATIENT_PHOTO_DIR)) ||
      environment.ACCOUNT_EMAIL_PROVIDER !== 'mock' || environment.ACCOUNT_RESEND_API_KEY ||
      environment.OPENAI_API_KEY || environment.ANTHROPIC_API_KEY ||
      environment.AUTH_COOKIE_SECURE === 'false' || environment.CORS_ORIGINS.length !== 1 ||
      !origin || !/^https:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || environment.ACCOUNT_EMAIL_ORIGIN !== origin ||
      keys.some(key => !/^[a-f0-9]{64}$/i.test(key ?? '')) || new Set(keys.map(k => k?.toLowerCase())).size !== keys.length) {
    throw new Error('Local preview requires isolated local test settings')
  }
}
if (bookingPreview || staffPortal || environment.PUBLIC_RELEASE_ONLY === 'true') {
  const disabledProviders = [messagingPreview ? 'disabled' : environment.SMS_PROVIDER, bookingPreview ? 'disabled' : environment.ACCOUNT_EMAIL_PROVIDER,
    ...(assistantPreview || hostedAI.text ? [] : [environment.WRITING_PROVIDER]),
    ...(assistantPreview || hostedAI.voice ? [] : [environment.VOICE_PROVIDER])].every(provider => provider === 'disabled')
  const disabledFlags = [environment.STRIPE_PAYMENTS_ENABLED, environment.STRIPE_LIVE_PAYMENTS_ENABLED,
    environment.STRIPE_TAX_ENABLED, environment.DEV_CHECKOUT_ENABLED, messagingPreview ? 'false' : environment.SMS_ENABLED,
    environment.SMS_EXTERNAL_APPROVED, hostedBooking ? 'false' : environment.ACCOUNT_EMAIL_APPROVED,
    ...(assistantPreview || hostedAI.text ? [] : [environment.WRITING_CLINICAL_ENABLED, environment.WRITING_NONCLINICAL_ENABLED]),
    ...(hostedAI.text ? [] : [environment.WRITING_EXTERNAL_APPROVED, environment.WRITING_PATIENT_DATA_APPROVED]),
    ...(hostedAI.voice ? [] : [environment.VOICE_EXTERNAL_APPROVED])].every(flag => flag === 'false')
  const callbackApproved = process.env.CALLBACK_EMAIL_APPROVED === 'true' || process.env.CALLBACK_SMS_APPROVED === 'true'
  if (!disabledProviders || !disabledFlags || callbackApproved || environment.STRIPE_SECRET_KEY || environment.STRIPE_WEBHOOK_SECRET) {
    throw new Error('Public release requires disabled payment and external/mock provider settings.')
  }
}

export const claudeScribe = environment.CLAUDE_SCRIBE_ENABLED === 'true'
if (claudeScribe || (!hostedAI.text && environment.WRITING_PROVIDER === 'claude')) {
  const db = new URL(environment.DATABASE_URL)
  if (process.env.NODE_ENV !== 'test' || environment.BACKEND_HOST !== '127.0.0.1' ||
      db.hostname !== '127.0.0.1' || !db.port || db.port === '5432' || db.pathname !== '/functional_release10' ||
      environment.CORS_ORIGINS.some(origin => new URL(origin).hostname !== '127.0.0.1')) {
    throw new Error('Claude onboarding requires the isolated local synthetic test environment.')
  }
}
if (claudeScribe && (bookingPreview || staffPortal || environment.PUBLIC_RELEASE_ONLY === 'true' ||
    environment.CLAUDE_DATA_APPROVED !== 'true' || !environment.ANTHROPIC_API_KEY)) {
  throw new Error('Scribe requires a separate approved provider configuration.')
}
