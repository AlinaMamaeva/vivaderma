import { chargeAttempt } from './provider-budget.js'
import { randomBytes } from 'node:crypto'
import twilio from 'twilio'
import { environment as env } from '../config/environment.js'
import { HttpError } from '../middleware/errors.js'

export function httpsBase(value?: string) {
  if (!value) return
  const url = new URL(value)
  if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
}

export function approvedTwilioConfiguration() {
  return env.SMS_PROVIDER === 'twilio' && env.SMS_EXTERNAL_APPROVED === 'true' &&
    !!env.SMS_TWILIO_ACCOUNT_SID && !!env.SMS_TWILIO_AUTH_TOKEN &&
    !!env.SMS_TWILIO_MESSAGING_SERVICE_SID && !!env.SMS_TWILIO_VERIFY_SERVICE_SID &&
    !!httpsBase(env.SMS_WEBHOOK_BASE_URL) && !!httpsBase(env.SMS_WEBSITE_URL)
}

export function smsMode() {
  if (env.SMS_ENABLED !== 'true') return 'disabled'
  if (env.SMS_PROVIDER === 'mock' && ['development', 'test'].includes(process.env.NODE_ENV ?? '')) return 'mock'
  return approvedTwilioConfiguration() ? 'twilio' : 'disabled'
}

export const fictionalPhone = (phone: string) => /^\+1[2-9]\d{2}55501\d{2}$/.test(phone)
export function smsProvider() {
  const mode = smsMode()
  if (mode === 'disabled') throw new HttpError(503, 'SMS_DISABLED', 'SMS is unavailable.')
  if (mode === 'mock') return {
    async send(_phone: string, _body: string, _attempt: string) { return 'SM' + randomBytes(16).toString('hex') },
    async start(phone: string) {
      if (!fictionalPhone(phone)) throw new HttpError(400, 'SMS_TEST_PHONE', 'Use a fictional 555-01xx number for this test.')
    },
    async check(phone: string, code: string) { return fictionalPhone(phone) && code === '000000' },
  }

  const client = twilio(env.SMS_TWILIO_ACCOUNT_SID!, env.SMS_TWILIO_AUTH_TOKEN!, { autoRetry: false, timeout: 8000, logLevel: 'error' })
  const service = client.verify.v2.services(env.SMS_TWILIO_VERIFY_SERVICE_SID!)
  return {
    async send(phone: string, body: string, attempt: string) {
      await chargeAttempt('twilio', env.TWILIO_DAILY_LIMIT)
      const message = await client.messages.create({
        to: phone, body, messagingServiceSid: env.SMS_TWILIO_MESSAGING_SERVICE_SID!,
        statusCallback: httpsBase(env.SMS_WEBHOOK_BASE_URL) + '/api/sms/twilio/status/' + attempt,
        contentRetention: 'discard', addressRetention: 'obfuscate',
      })
      return message.sid
    },
    async start(phone: string) { await chargeAttempt('twilio', env.TWILIO_DAILY_LIMIT); await service.verifications.create({ to: phone, channel: 'sms' }) },
    async check(phone: string, code: string) {
      await chargeAttempt('twilio', env.TWILIO_DAILY_LIMIT)
      try { return (await service.verificationChecks.create({ to: phone, code })).status === 'approved' }
      catch (error) {
        if (providerStatus(error) === 404 || providerStatus(error) === 400) return false
        throw error
      }
    },
  }
}

export function providerStatus(error: unknown) {
  return error instanceof HttpError ? error.status : error && typeof error === 'object' && 'status' in error ? error.status : undefined
}

export function optedOutByProvider(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 21610
}

export function verificationError(error: unknown): never {
  if (error instanceof HttpError) throw error
  throw new HttpError(502, 'SMS_VERIFY_UNAVAILABLE', 'Phone verification is temporarily unavailable.')
}
