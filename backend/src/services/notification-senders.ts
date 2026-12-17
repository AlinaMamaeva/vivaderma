import type { NotificationChannel } from '../generated/prisma/client.js'

type ContactDetails = { name: string; email: string; phone: string }
type NotificationSender = {
  name: NotificationChannel
  send: (id: string, details: ContactDetails) => Promise<Response>
}

export function sendResendEmail(apiKey: string, idempotencyKey: string,
  message: { from: string; to: string[]; subject: string; text: string }, fetchRequest = fetch) {
  return fetchRequest('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10000),
  })
}

export function notificationSenders(env = process.env, fetchRequest = fetch) {
  const {
    RESEND_API_KEY,
    VIVADERMA_EMAIL_FROM,
    VIVADERMA_CALLBACK_EMAIL,
    TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN,
    TWILIO_SMS_FROM,
    VIVADERMA_CALLBACK_PHONE,
  } = env
  const channels: NotificationSender[] = []
  if (RESEND_API_KEY && VIVADERMA_EMAIL_FROM && VIVADERMA_CALLBACK_EMAIL) {
    channels.push({
      name: 'email',
      send(id, { name, email, phone }) {
        return sendResendEmail(RESEND_API_KEY, 'vivaderma-callback/' + id, {
          from: VIVADERMA_EMAIL_FROM,
          to: [VIVADERMA_CALLBACK_EMAIL],
          subject: 'Viva Derma: New callback request',
          text: `Request: ${id}\nName: ${name}\nEmail: ${email}\nPhone: ${phone}`,
        }, fetchRequest)
      },
    })
  }

  if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_SMS_FROM && VIVADERMA_CALLBACK_PHONE) {
    channels.push({
      name: 'sms',
      send(id) {
        const account = TWILIO_ACCOUNT_SID
        const auth = Buffer.from(`${account}:${TWILIO_AUTH_TOKEN}`).toString('base64')
        return fetchRequest(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}` },
          body: new URLSearchParams({
            From: TWILIO_SMS_FROM,
            To: VIVADERMA_CALLBACK_PHONE,
            Body: `Viva Derma: New callback request ${id}. Check your email for details.`,
          }),
          signal: AbortSignal.timeout(10_000),
        })
      },
    })
  }

  return channels
}
