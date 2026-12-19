import { writeSync } from 'node:fs'
import { types } from 'node:util'
import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'

// Only literals from this registry cross the logging boundary. Never serialize
// an exception, request, provider response, database value or caller metadata.
const events = {
  api: ['REQUEST_REJECTED', 'INVALID_JSON', 'INVALID_REQUEST', 'PAYLOAD_TOO_LARGE',
    'EMAIL_IN_USE', 'INVALID_CREDENTIALS', 'AUTH_REQUIRED', 'FORBIDDEN', 'AUTH_RATE_LIMIT', 'RATE_LIMIT', 'RATE_LIMIT_UNAVAILABLE', 'WORK_BUSY', 'PHOTO_REFERENCE_UNAVAILABLE', 'EMAIL_BUSY', 'EMAIL_UNAVAILABLE',
    'UNTRUSTED_ORIGIN', 'CALLBACK_SAVE_FAILED', 'CONTACT_SAVE_FAILED', 'INTERNAL_ERROR',
    'RESPONSE_INTERRUPTED', 'SERVICE_FAILURE', 'STRIPE_RETRY', 'STRIPE_TAX_UNAVAILABLE',
    'VOICE_PROVIDER_FAILED', 'WRITING_PROVIDER_FAILED', 'WRITING_TIMEOUT'],
  database: ['POOL_ERROR', 'CONNECTION_ERROR', 'P2002', 'P2003', 'P2025', 'P2034', 'P1001', 'P2024'],
  worker: ['PAYMENT_RETRY', 'RESERVATION_CLEANUP_FAILED', 'NOTIFICATION_DISPATCH_FAILED',
    'SMS_QUEUE_FAILED', 'ACCOUNT_EMAIL_QUEUE_FAILED', 'CALLBACK_QUEUE_FAILED', 'RATE_LIMIT_UNAVAILABLE'],
  provider: ['CALLBACK_SEND_FAILED', 'CALLBACK_RETRY', 'CALLBACK_EXHAUSTED', 'CALLBACK_QUARANTINED',
    'CALLBACK_AMBIGUOUS', 'CALLBACK_REJECTED', 'CALLBACK_ACCEPTED',
    'ACCOUNT_EMAIL_FAILED', 'SMS_SEND_FAILED', 'CALLBACK_UNCONFIGURED'],
  storage: ['TREATMENT_UPLOAD_FAILED', 'TREATMENT_CLEANUP_FAILED', 'SUBMISSION_UPLOAD_FAILED',
    'PATIENT_UPLOAD_FAILED', 'PRODUCT_CLEANUP_FAILED', 'PRODUCT_UPLOAD_FAILED'],
  process: ['SERVER_STARTED', 'SHUTDOWN_FAILED', 'SHUTDOWN_TIMEOUT', 'UNCAUGHT_EXCEPTION', 'UNHANDLED_REJECTION',
    'UNSAFE_DEBUG_CONFIGURATION', 'ADMIN_SEED_FAILED', 'IMPORT_CONFLICT', 'MAINTENANCE_FAILED', 'EXPIRATION_FAILED'],
} as const

type Event = keyof typeof events
type Level = 'info' | 'warn' | 'error'
type Channel = 'sms' | 'email'

// Keys are server-side response or attempt objects. A UUID in metadata, even
// a valid one, is never accepted as an identifier.
const ids = new WeakMap<object, string>()
function correlation(context: unknown) {
  if (!context || typeof context !== 'object') return randomUUID()
  const id = ids.get(context) ?? randomUUID()
  ids.set(context, id)
  return id
}

export const requestCorrelation: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Request-ID', correlation(res))
  next()
}

type Fields = { context?: object; status?: number; channel?: Channel; attempt?: number }

// Reject proxies, inherited fields and accessors without running user code.
function field(fields: Fields, key: keyof Fields): unknown {
  if (!fields || typeof fields !== 'object' || types.isProxy(fields)) return
  const descriptor = Object.getOwnPropertyDescriptor(fields, key)
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined
}

function serialize(event: Event, code: string, severity: Level, fields: Fields) {
  const category = typeof event === 'string' && Object.hasOwn(events, event) ? event : 'api'
  const allowed: readonly string[] = events[category]
  const raw = field(fields, 'status')
  const status = typeof raw === 'number' && Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : undefined
  const channel = field(fields, 'channel')
  const attempt = field(fields, 'attempt')
  return JSON.stringify({
    __proto__: null,
    timestamp: new Date().toISOString(), severity, event: category, correlationId: correlation(field(fields, 'context')),
    code: allowed.includes(code) ? code : status && status < 500 ? 'REQUEST_REJECTED' : 'SERVICE_FAILURE',
    status,
    channel: channel === 'sms' || channel === 'email' ? channel : undefined,
    attempt: typeof attempt === 'number' && Number.isInteger(attempt) && attempt >= 1 && attempt <= 6 ? attempt : undefined,
  })
}

export function diagnostic(event: Event, code: string, severity: Level, fields: Fields = {}) {
  const level = severity === 'info' || severity === 'warn' ? severity : 'error'
  console[level](serialize(event, code, level, fields))
}

export function fatal(code: 'UNCAUGHT_EXCEPTION' | 'UNHANDLED_REJECTION' | 'UNSAFE_DEBUG_CONFIGURATION'): never {
  // process.exit can discard queued console writes when stderr is a pipe.
  try { writeSync(2, serialize('process', code, 'error', {}) + '\n') }
  finally { process.exit(1) }
}
