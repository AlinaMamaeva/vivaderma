import { createHash } from 'node:crypto'
import type { NotificationChannel } from '../generated/prisma/client.js'
import { callbackEmailSettings, callbackSmsSettings } from '../schemas/environment.js'

export function sendResendEmail(apiKey: string, idempotencyKey: string,
  message: { from: string; reply_to?: string; to: string[]; subject: string; text: string }, fetchRequest = fetch) {
  return fetchRequest('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10000),
  })
}

export const callbackMaxAgeMs = 30 * 60_000
const alertText = 'A new callback request is available. Sign in to the Viva Derma admin portal to review it.'

// Include the normalized endpoint, activation and provider identity. No raw
// configuration is persisted. Credential rotation invalidates outstanding jobs.
function policy(channel: NotificationChannel, env: NodeJS.ProcessEnv) {
  if (channel === 'email') {
    const parsed = callbackEmailSettings.safeParse(env)
    if (parsed.success) return { channel, settings: parsed.data, from: parsed.data.CALLBACK_EMAIL_ACTIVE_FROM }
  } else if (channel === 'sms') {
    const parsed = callbackSmsSettings.safeParse(env)
    if (parsed.success) return { channel, settings: parsed.data, from: parsed.data.CALLBACK_SMS_ACTIVE_FROM }
  }
}

function fingerprint(current: NonNullable<ReturnType<typeof policy>>) {
  return createHash('sha256').update(JSON.stringify(current)).digest('hex')
}

export function callbackBinding(channel: NotificationChannel, env: NodeJS.ProcessEnv) {
  const current = policy(channel, env)
  return current && current.from <= Date.now() ? fingerprint(current) : null
}

export type ClaimedAlert = {
  channel: NotificationChannel
  policyHash: string
  deliveryKey: string
  createdAt: Date
  leaseUntil: Date
  attempts: number
}

// No await between authorization and transport. Never follow provider redirects.
// A missing response here means authorization failed before any network I/O.
export function sendCallback(job: ClaimedAlert, env: NodeJS.ProcessEnv, transport: typeof fetch) {
  const current = policy(job.channel, env)
  const created = job.createdAt.getTime()
  const now = Date.now()
  if (!(job.leaseUntil?.getTime() > now) || !current || fingerprint(current) !== job.policyHash || !Number.isFinite(created) ||
      created < current.from || created > now || now - created >= callbackMaxAgeMs) return
  if (current.channel === 'email') {
    const email = current.settings
    return sendResendEmail(email.RESEND_API_KEY, 'callback/' + job.deliveryKey, {
      from: email.VIVADERMA_EMAIL_FROM, to: [email.VIVADERMA_CALLBACK_EMAIL],
      subject: 'New callback request', text: alertText,
    }, (url, options) => transport(url, { ...options, redirect: 'error' }))
  }
  const sms = current.settings
  const account = sms.TWILIO_ACCOUNT_SID
  const auth = Buffer.from(account + ':' + sms.TWILIO_AUTH_TOKEN).toString('base64')
  return transport('https://api.twilio.com/2010-04-01/Accounts/' + account + '/Messages.json', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ From: sms.TWILIO_SMS_FROM, To: sms.VIVADERMA_CALLBACK_PHONE, Body: alertText }),
  })
}
