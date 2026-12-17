const maxAttempts = 6
const leaseMs = 60_000
const pollMs = 5_000

export function createCallbackNotifications(db, env = process.env, fetchRequest = fetch) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS callback_notifications (
      request_id TEXT NOT NULL REFERENCES requests(id),
      channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      accepted_at INTEGER,
      PRIMARY KEY (request_id, channel)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS enqueue_callback_notifications
    AFTER INSERT ON requests WHEN NEW.kind = 'callback'
    BEGIN
      INSERT INTO callback_notifications (request_id, channel)
      VALUES (NEW.id, 'email'), (NEW.id, 'sms');
    END;
  `)

  const claim = db.prepare(`
    UPDATE callback_notifications SET
      attempts = attempts + 1, next_attempt_at = ?
    WHERE (request_id, channel) = (
      SELECT request_id, channel FROM callback_notifications
      WHERE channel = ? AND accepted_at IS NULL AND attempts < ? AND next_attempt_at <= ?
      ORDER BY next_attempt_at, request_id LIMIT 1
    )
    RETURNING request_id, attempts
  `)
  const getRequest = db.prepare('SELECT name, email, phone FROM requests WHERE id = ?')
  const accept = db.prepare(`
    UPDATE callback_notifications SET accepted_at = ?
    WHERE request_id = ? AND channel = ? AND attempts = ?
  `)
  const reschedule = db.prepare(`
    UPDATE callback_notifications SET next_attempt_at = ?
    WHERE request_id = ? AND channel = ? AND attempts = ?
  `)

  const channels = []
  if (env.RESEND_API_KEY && env.VIVADERMA_EMAIL_FROM && env.VIVADERMA_CALLBACK_EMAIL) {
    channels.push({
      name: 'email',
      send(id, { name, email, phone }) {
        return fetchRequest('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': `vivaderma-callback/${id}`,
          },
          body: JSON.stringify({
            from: env.VIVADERMA_EMAIL_FROM,
            to: [env.VIVADERMA_CALLBACK_EMAIL],
            subject: 'Viva Derma: New callback request',
            text: `Request: ${id}\nName: ${name}\nEmail: ${email}\nPhone: ${phone}`,
          }),
          signal: AbortSignal.timeout(10_000),
        })
      },
    })
  }

  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_SMS_FROM && env.VIVADERMA_CALLBACK_PHONE) {
    channels.push({
      name: 'sms',
      send(id) {
        const account = env.TWILIO_ACCOUNT_SID
        const auth = Buffer.from(`${account}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')
        return fetchRequest(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}` },
          body: new URLSearchParams({
            From: env.TWILIO_SMS_FROM,
            To: env.VIVADERMA_CALLBACK_PHONE,
            Body: `Viva Derma: New callback request ${id}. Check your email for details.`,
          }),
          signal: AbortSignal.timeout(10_000),
        })
      },
    })
  }

  let running = false
  async function processPending() {
    if (running) return
    running = true
    try {
      await Promise.all(channels.map(async (channel) => {
        const now = Date.now()
        const job = claim.get(now + leaseMs, channel.name, maxAttempts, now)
        if (!job) return

        const { request_id: id, attempts } = job
        try {
          const response = await channel.send(id, getRequest.get(id))
          await response.body?.cancel()
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          accept.run(Date.now(), id, channel.name, attempts)
        } catch {
          const retryDelay = 30_000 * 2 ** (attempts - 1)
          reschedule.run(Date.now() + retryDelay, id, channel.name, attempts)
          console.warn(`Callback ${id}: ${channel.name} notification failed (attempt ${attempts}/${maxAttempts})`)
        }
      }))
    } finally {
      running = false
    }
  }

  function start() {
    for (const name of ['email', 'sms']) {
      if (!channels.some((channel) => channel.name === name)) {
        console.warn(`Callback ${name} notifications are queued until configuration is provided.`)
      }
    }
    if (!channels.length) return

    const poll = () => processPending().catch(() => console.error('Callback notification worker failed.'))
    poll()
    setInterval(poll, pollMs).unref()
  }

  return { start, processPending }
}
