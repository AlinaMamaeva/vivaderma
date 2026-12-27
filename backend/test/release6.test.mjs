import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { configureMockAccountEmail, fixtureFetch } from './helpers/registration-client.mjs'

test('Release 6: verified inbox, consent, language and mock delivery', async () => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.pathname, '/functional_release6')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.href, process.env.DATABASE_URL)
  const origin = 'https://localhost:5173'
  const secret = () => randomBytes(32).toString('hex')
  configureMockAccountEmail(origin)
  Object.assign(process.env, {
    RELEASE_6_LOCAL: 'true', SMS_ENABLED: 'true', SMS_PROVIDER: 'mock', SMS_WEBSITE_URL: origin, PATIENT_PHOTO_DIR: resolve('data/release6-private'), AUTH_JWT_SECRET: secret(), RATE_LIMIT_SECRET: secret(),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin, PRIVATE_PHOTO_WRITES: 'integrity-v1',
  })
  const config = new URL('../dist/config/environment.js', import.meta.url).href
  for (const override of [{ NODE_ENV: 'production' }, { RELEASE_5_LOCAL: 'true' }, { SMS_PROVIDER: 'twilio' },
    { SMS_EXTERNAL_APPROVED: 'true' }, { RELEASE_3_LOCAL: 'true' }, { STAFF_PORTAL_ONLY: 'true' },
    { STRIPE_PAYMENTS_ENABLED: 'true' }, { ACCOUNT_EMAIL_PROVIDER: 'resend' },
    { BACKEND_HOST: '0.0.0.0' }, { PRIVATE_PHOTO_WRITES: 'paused' },
    { PATIENT_PHOTO_DIR: '/other' }, { RELEASE_4_LOCAL: 'true' }]) {
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(' + JSON.stringify(config) + ')'],
      { env: { ...process.env, ...override }, stdio: 'ignore' })
    assert.equal(probe.status, 1)
  }
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { closeRateLimits } = await import('../dist/middleware/rate-limit.js')
  await mkdir(process.env.PATIENT_PHOTO_DIR, { mode: 0o700, recursive: true })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  const password = secret()
  async function call(path, actor, method = 'GET', data, source = origin) {
    return fixtureFetch(base + path, { method, headers: { origin: source, 'content-type': 'application/json',
      ...(actor && { cookie: actor.cookie, 'x-private-identity': actor.id }) }, body: JSON.stringify(data) })
  }
  async function session(email, admin = false) {
    const fullName = admin ? 'Jordan Example' : email.startsWith('casey') ? 'Casey Example' : 'Taylor Example'
    if (admin) await prisma.user.create({ data: { fullName, email, role: 'ADMIN', passwordHash: await hashPassword(password) } })
    const r = await call(admin ? '/auth/login' : '/auth/register', null, 'POST',
      admin ? { email, password } : { fullName, email, password })
    assert.equal(r.status, admin ? 200 : 201)
    const header = r.headers.get('set-cookie')
    assert.ok(['__Host-', 'HttpOnly', 'SameSite=Lax', 'Secure'].every(flag => header.includes(flag)))
    const { user } = await r.json()
    return { id: user.id, cookie: header.split(';')[0] }
  }
  async function check(path, actor, status = 200, data, method = data ? 'POST' : 'GET') {
    const response = await call(path, actor, method, data)
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status)
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : null
  }
  try {
    assert.deepEqual(await check('/site-mode'), { publicOnly: false, bookingPreview: true, clinicalPreview: true, photoPreview: true, messagingPreview: true })
    const patient = await session('casey@example.test')
    const other = await session('taylor@example.test')
    const staff = await session('staff@example.test', true)
    const id = (await check('/account/profile', patient)).id
    const basePath = '/admin/patients/' + id
    const inbox = '/account/messages/conversation'
    const start = '/admin/patient-messages/patients/' + id + '/conversation'
    await check(start, staff, 409, {})
    await verifiedPatient(prisma, 'casey@example.test', true)
    const { id: thread } = await check(start, staff, 201, {})
    const adminThread = '/admin/patient-messages/conversations/' + thread
    const mine = inbox + 's/' + thread
    await check(adminThread + '/voice', staff, 404)
    await check('/admin/writing/suggest', staff, 404, {})
    await check('/shop', patient, 404)
    await check('/sms/twilio/inbound', null, 404, {})
    const settings = { reminders: true, reminderHours: 24, quietStart: 0, quietEnd: 0,
      enabledEvents: ['APPOINTMENT_REMINDER','APPOINTMENT_CONFIRMED','PATIENT_MESSAGE'], shortTemplates: [] }
    await check('/admin/sms/settings', staff, 200, settings, 'PUT')
    const prefs = '/account/sms'
    const selection = { phone: '+12125550172', language: 'ru', categories: ['APPOINTMENTS','ACCOUNT'], optIn: false }
    await check(prefs, patient, 200, selection, 'PUT')
    await check(prefs + '/verification', patient, 204, {})
    await check(prefs + '/verification/check', patient, 200, { code: '000000' })
    await check(prefs, patient, 200, { ...selection, optIn: true }, 'PUT')
    assert.equal((await check(prefs, patient)).language, 'ru')
    const content = 'Synthetic confidential text'
    await check(adminThread + '/messages', staff, 201, { content, requestId: randomUUID() })
    assert.equal((await check(mine, patient)).unread, 1)
    await check(mine, other, 404)
    await check(mine, { ...patient, id: other.id }, 409)
    const alerts = await check('/notifications', patient)
    assert.equal(alerts.unread, 1)
    assert.ok(!JSON.stringify(alerts).includes(content))
    await check('/notifications/' + alerts.items[0].id + '/read', other, 404, {})
    const { processSmsQueue } = await import('../dist/services/sms-queue.js')
    const sent = []
    await processSmsQueue(10, () => ({ async send(_to, body) {
      sent.push(body)
      return 'SM' + randomBytes(16).toString('hex')
    } }))
    assert.equal(sent.length, 1)
    assert.match(sent[0], /личное сообщение/)
    assert.ok(!sent[0].includes(content))
    await check(prefs, patient, 200, { ...selection, language: 'en' }, 'PUT')
    await check(adminThread + '/messages', staff, 201, { content, requestId: randomUUID() })
    assert.equal(await prisma.smsJob.count(), 1)
    const { processAccountEmails } = await import('../dist/services/account-email.js')
    await check('/auth/security/forgot-password', null, 204, { email: 'casey@example.test' })
    const { processAccountIntake } = await import('../dist/services/account-intake.js')
    await processAccountIntake()
    await processAccountEmails()
    assert.ok(await prisma.accountEmailJob.count({ where: { status: 'SENT' } }))
    await check('/auth/logout', patient, 204, {})
    await check(mine, patient, 401)
  } finally {
    server.closeAllConnections()
    server.close()
    await closeRateLimits()
    await prisma.$disconnect()
  }
})
