import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { classify } from '../dist/services/claude-scribe.js'

test('Scribe accepts only one known label per line and sends no destination IDs', async () => {
  const signal = new AbortController().signal
  const source = ['Synthetic line 1', 'Synthetic line 2']
  const call = (labels, reason = 'end_turn') => classify('visit', source, 'fixture', signal, async (url, init) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages')
    assert.equal(init.redirect, 'error')
    assert.equal(JSON.parse(init.body).model, 'claude-haiku-5-5')
    assert.equal(JSON.parse(init.body).thinking.type, 'disabled')
    assert.deepEqual(JSON.parse(init.body).messages, [{ role: 'user', content: JSON.stringify(source) }])
    return Response.json({ stop_reason: reason, content: [{ type: 'text', text: JSON.stringify({ labels }) }] })
  })
  assert.deepEqual(await call(['Reason', 'Progress']), ['Reason', 'Progress'])
  for (const labels of [['Reason'], ['Reason', 'Reason'], ['Treatment', 'Unclear'], ['New diagnosis', 'Progress'], ['Private note', 'Treatment']]) {
    await assert.rejects(call(labels))
  }
  await assert.rejects(call(['Reason', 'Treatment'], 'max_tokens'))
  for (const line of ['Private note: hidden', 'synthetic@example.test', '212-555-0101']) {
    let sent = false
    await assert.rejects(classify('plan', [line], 'fixture', signal, async () => { sent = true }))
    assert.equal(sent, false)
  }
})

test('test-only payments, atomic quotas and linkless appointment notices with recipient revalidation', async () => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/functional_release10')
  assert.equal(process.env.DATABASE_URL, db.href)
  const origin = 'https://sample.example.test'
  Object.assign(process.env, { CORS_ORIGINS: origin, AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    ACCOUNT_EMAIL_SECRET: randomBytes(32).toString('hex'), ACCOUNT_EMAIL_ORIGIN: origin,
    ACCOUNT_EMAIL_PROVIDER: 'resend', ACCOUNT_EMAIL_APPROVED: 'true', ACCOUNT_RESEND_API_KEY: 'fixture',
    ACCOUNT_EMAIL_FROM: 'sender@example.test', STRIPE_SECRET_KEY: 'sk_live_fixture',
    STRIPE_LIVE_PAYMENTS_ENABLED: 'true', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' })
  const { environment, claudeScribe } = await import('../dist/config/environment.js')
  const { stripeConfiguration } = await import('../dist/config/stripe.js')
  assert.equal(stripeConfiguration().configured, false)
  assert.equal(claudeScribe, false)
  const { prisma } = await import('../dist/config/database.js')
  const { chargeAttempt } = await import('../dist/services/provider-budget.js')
  const { processAccountEmails, enqueueAppointmentNotice } = await import('../dist/services/account-email.js')
  try {
    const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => chargeAttempt('voice', 2)))
    assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 2)
    await assert.rejects(chargeAttempt('twilio', 0), { status: 429 })
    const user = await prisma.user.create({ data: { fullName: 'Synthetic', email: 'fiction@example.test', passwordHash: 'unused', emailVerifiedAt: new Date() } })
    const patient = await prisma.patientProfile.create({ data: { userId: user.id } })
    await prisma.treatment.create({ data: { id: 'fixture', name: 'Synthetic', duration: 30 } })
    const appointment = await prisma.appointment.create({ data: {
      patientProfileId: patient.id, treatmentId: 'fixture', treatmentName: 'Synthetic', treatmentDuration: 30,
      appointmentDate: new Date(), startsAt: new Date(), endsAt: new Date(Date.now() + 1800000),
      clientName: 'Synthetic', email: 'other@example.test', phone: '2125550100',
    } })
    const queue = () => prisma.$transaction(tx => enqueueAppointmentNotice(tx, appointment.id))
    await queue()
    assert.equal(await prisma.accountEmailJob.count(), 0)
    environment.APPOINTMENT_EMAIL_APPROVED = 'true'
    const sent = []
    const drain = () => processAccountEmails(5, async (_, message) => { sent.push(message); return new Response() })
    await queue()
    await drain()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, user.email)
    assert.doesNotMatch(sent[0].text, /token|appointment|Synthetic|fixture/i)
    await queue()
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } })
    await drain()
    assert.equal(sent.length, 1)
  } finally { await prisma.$disconnect() }
})
