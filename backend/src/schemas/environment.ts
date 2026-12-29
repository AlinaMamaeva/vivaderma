import { isIP } from 'node:net'
import { z } from 'zod'

const originSchema = z.string().refine((value) => {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value
  } catch {
    return false
  }
}, 'Expected an HTTP(S) origin without a path or trailing slash')

export const environmentSchema = z.object({
  STORE_ADMIN_ENABLED: z.enum(['true', 'false']).default('false'),
  CLIENT_SKINCARE_ENABLED: z.enum(['true', 'false']).default('false'),
  PATIENT_BOOKING_ONLY: z.enum(['true', 'false']).default('false'),
  STAFF_PORTAL_ONLY: z.enum(['true', 'false']).default('false'),
  RELEASE_9_LOCAL: z.enum(['true', 'false']).default('false'),
  RELEASE_9_MOCK_FORMAT: z.enum(['openai', 'claude']).default('openai'),
  RELEASE_8_LOCAL: z.enum(['true', 'false']).default('false'),
  RELEASE_7_LOCAL: z.enum(['true', 'false']).default('false'),
  RELEASE_6_LOCAL: z.enum(['true', 'false']).default('false'),
  RELEASE_5_LOCAL: z.enum(['true', 'false']).default('false'),
  RELEASE_4_LOCAL: z.enum(['true', 'false']).default('false'),
  RELEASE_3_LOCAL: z.enum(['true', 'false']).default('false'),
  PUBLIC_RELEASE_ONLY: z.enum(['true', 'false']).default('false'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(30).default(10),
  OPERATIONS_TOKEN: z.preprocess(value => value === '' ? undefined : value, z.string().regex(/^[0-9a-fA-F]{64}$/).optional()),
  OPERATIONS_BACKUP_PUBLIC_KEY: z.preprocess(value => value === '' ? undefined : value, z.string().regex(/^[A-Za-z0-9_-]{59}$/).optional()),
  OPERATIONS_BACKUP_STATUS_FILE: z.preprocess(value => value === '' ? undefined : value, z.string().min(1).optional()),
  RATE_LIMIT_SECRET: z.preprocess(value => value === '' ? undefined : value, z.string().regex(/^[0-9a-fA-F]{64}$/).optional()),
  TRUSTED_PROXY_CIDRS: z.string().default('').transform(value => value.split(',').map(v => v.trim()).filter(Boolean))
    .pipe(z.array(z.string().refine(value => {
      const [address, prefix, extra] = value.split('/')
      const version = isIP(address)
      return !!version && extra === undefined && (prefix === undefined ||
        (/^\d+$/.test(prefix) && Number(prefix) > 0 && Number(prefix) <= (version === 4 ? 32 : 128)))
    }, 'Expected a trusted IP address or nonzero CIDR'))),
  BACKEND_HOST: z.string().min(1).default('127.0.0.1'),
  BACKEND_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  CORS_ORIGINS: z.string().default('').transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean))
    .pipe(z.array(originSchema)),
  CLINIC_TIME_ZONE: z.string().optional(),
  CLINIC_WORKDAYS: z.string().optional(),
  CLINIC_OPENS_AT: z.string().optional(),
  CLINIC_CLOSES_AT: z.string().optional(),
  AUTH_JWT_SECRET: z.preprocess((value) => value === '' ? undefined : value, z.string().regex(/^[0-9a-fA-F]{64}$/).optional()),
  AUTH_COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  PATIENT_PHOTO_DIR: z.string().trim().min(1).optional(),
  SMS_PROVIDER: z.enum(["disabled", "mock", "twilio"]).default("disabled"),
  SMS_ENABLED: z.enum(["true", "false"]).default("false"),
  SMS_EXTERNAL_APPROVED: z.enum(["true", "false"]).default("false"),
  SMS_WORKER_ENABLED: z.enum(["true", "false"]).default("true"),
  SMS_WEBSITE_URL: z.url().optional(),
  SMS_WEBHOOK_BASE_URL: z.url().optional(),
  SMS_TWILIO_ACCOUNT_SID: z.string().regex(/^AC[0-9a-fA-F]{32}$/).optional(),
  SMS_TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
  SMS_TWILIO_MESSAGING_SERVICE_SID: z.string().regex(/^MG[0-9a-fA-F]{32}$/).optional(),
  SMS_TWILIO_VERIFY_SERVICE_SID: z.string().regex(/^VA[0-9a-fA-F]{32}$/).optional(),
  ACCOUNT_EMAIL_PROVIDER: z.enum(["disabled","mock","resend"]).default("disabled"),
  ACCOUNT_EMAIL_APPROVED: z.enum(["true","false"]).default("false"),
  ACCOUNT_EMAIL_SECRET: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
  ACCOUNT_EMAIL_ORIGIN: z.url().optional(),
  ACCOUNT_EMAIL_FROM: z.string().min(1).max(254).optional(),
  ACCOUNT_RESEND_API_KEY: z.string().min(1).optional(),
  ACCOUNT_VERIFY_MINUTES: z.coerce.number().int().min(5).max(1440).default(1440),
  ACCOUNT_RESET_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
  ACCOUNT_INVITE_HOURS: z.coerce.number().int().min(1).max(168).default(72),
  STRIPE_TEST_ONLY: z.enum(['true','false']).default('true'),
  HOSTED_CLAUDE_ENABLED: z.enum(['true','false']).default('false'),
  HOSTED_TRANSCRIPTION_ENABLED: z.enum(['true','false']).default('false'),
  VOICE_RECORDING_APPROVED: z.enum(['true','false']).default('false'),
  CLAUDE_SCRIBE_ENABLED: z.enum(['true','false']).default('false'),
  CLAUDE_DATA_APPROVED: z.enum(['true','false']).default('false'),
  ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
  APPOINTMENT_EMAIL_APPROVED: z.enum(['true','false']).default('false'),
  VOICE_DATA_APPROVED: z.enum(['true','false']).default('false'),
  VOICE_DAILY_LIMIT: z.coerce.number().int().min(0).max(500).default(0),
  RESEND_DAILY_LIMIT: z.coerce.number().int().min(0).max(1000).default(0),
  TWILIO_DAILY_LIMIT: z.coerce.number().int().min(0).max(500).default(0),
  WRITING_PROVIDER: z.enum(["disabled", "mock", "claude"]).default("disabled"),
  WRITING_CLINICAL_ENABLED: z.enum(["true", "false"]).default("false"),
  WRITING_NONCLINICAL_ENABLED: z.enum(["true", "false"]).default("false"),
  WRITING_EXTERNAL_APPROVED: z.enum(["true", "false"]).default("false"),
  WRITING_PATIENT_DATA_APPROVED: z.enum(["true", "false"]).default("false"),
  WRITING_MAX_INPUT: z.coerce.number().int().min(100).max(5000).default(4000),
  WRITING_MAX_OUTPUT: z.coerce.number().int().min(100).max(5000).default(4000),
  WRITING_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(40),
  WRITING_TIMEOUT_MS: z.coerce.number().int().min(100).max(18000).default(16000),
  VOICE_PROVIDER: z.enum(['disabled', 'mock', 'openai']).default('disabled'),
  VOICE_MAX_SECONDS: z.coerce.number().int().min(1).max(300).default(300),
  VOICE_EXTERNAL_APPROVED: z.enum(['true', 'false']).default('false'),
  OPENAI_API_KEY: z.string().trim().optional(),
  OPENAI_PROJECT_ID: z.string().trim().optional(),
  VOICE_FFMPEG_PATH: z.string().trim().min(1).default('ffmpeg'),
  VOICE_FFPROBE_PATH: z.string().trim().min(1).default('ffprobe'),
  STRIPE_PAYMENTS_ENABLED: z.enum(['true', 'false']).default('false'),
  STRIPE_LIVE_PAYMENTS_ENABLED: z.enum(['true', 'false']).default('false'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_TAX_ENABLED: z.enum(['true', 'false']).default('false'),
  STRIPE_PRODUCT_TAX_CODE: z.string().optional(),
  STRIPE_FRONTEND_URL: z.string().optional(),
  DEV_CHECKOUT_ENABLED: z.enum(['true', 'false']).default('false'),
  DEV_TAX_BPS: z.coerce.number().int().min(0).max(10000).optional(),
  SHOP_RESERVATION_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  PRODUCT_IMAGE_DIR: z.string().trim().min(1).optional(),
  TREATMENT_IMAGE_DIR: z.string().trim().min(1).optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
})

// Parse each channel independently at enqueue and dispatch. Invalid optional
// delivery settings must not prevent public intake or disable the other channel.
const activation = z.iso.datetime().refine(value => !/\.\d{4,}Z$/.test(value)).transform(value => Date.parse(value)).refine(Number.isFinite)
const mailbox = z.string().max(254).regex(/^[^\r\n]+$/).trim().pipe(z.email())
  .transform(value => value.replace(/@.+$/, domain => domain.toLowerCase()))
const phone = z.string().max(32).regex(/^ *\+[1-9]\d*(?:[ -]\d+)* *$/)
  .transform(value => value.replace(/[ -]/g, '')).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/))

export const callbackEmailSettings = z.object({
  CALLBACK_EMAIL_APPROVED: z.literal('true'),
  CALLBACK_EMAIL_ACTIVE_FROM: activation,
  CALLBACK_EMAIL_APPROVED_RECIPIENT: mailbox,
  VIVADERMA_CALLBACK_EMAIL: mailbox,
  VIVADERMA_EMAIL_FROM: mailbox,
  RESEND_API_KEY: z.string().regex(/^re_[A-Za-z0-9_-]{20,128}$/),
}).refine(v => v.CALLBACK_EMAIL_APPROVED_RECIPIENT === v.VIVADERMA_CALLBACK_EMAIL)

export const callbackSmsSettings = z.object({
  CALLBACK_SMS_APPROVED: z.literal('true'),
  CALLBACK_SMS_ACTIVE_FROM: activation,
  CALLBACK_SMS_APPROVED_RECIPIENT: phone,
  VIVADERMA_CALLBACK_PHONE: phone,
  TWILIO_SMS_FROM: phone,
  TWILIO_ACCOUNT_SID: z.string().regex(/^AC[\da-f]{32}$/i),
  TWILIO_AUTH_TOKEN: z.string().regex(/^[\da-f]{32}$/i),
}).refine(v => v.CALLBACK_SMS_APPROVED_RECIPIENT === v.VIVADERMA_CALLBACK_PHONE &&
  v.TWILIO_SMS_FROM !== v.VIVADERMA_CALLBACK_PHONE)
