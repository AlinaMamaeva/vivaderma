import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { configureMockAccountEmail, fixtureFetch } from './helpers/registration-client.mjs'

test('Release 9: reviewed mock writing, voice identity and scoped audit', async () => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.pathname, '/functional_release9')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.href, process.env.DATABASE_URL)
  const origin = 'https://localhost:5173'
  const secret = () => randomBytes(32).toString('hex')
  configureMockAccountEmail(origin)
  Object.assign(process.env, {
    RELEASE_7_LOCAL: 'true', RELEASE_8_LOCAL: 'true', RELEASE_9_LOCAL: 'true',
    PRODUCT_IMAGE_DIR: resolve('data/release7-products'), WRITING_PROVIDER: 'mock', VOICE_PROVIDER: 'mock',
    WRITING_CLINICAL_ENABLED: 'true', WRITING_NONCLINICAL_ENABLED: 'true', RELEASE_9_MOCK_FORMAT: 'claude',
    SMS_ENABLED: 'true', SMS_PROVIDER: 'mock', SMS_WEBSITE_URL: origin, PATIENT_PHOTO_DIR: resolve('data/release9-private'), AUTH_JWT_SECRET: secret(), RATE_LIMIT_SECRET: secret(),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin, PRIVATE_PHOTO_WRITES: 'integrity-v1',
  })
  const config = new URL('../dist/config/environment.js', import.meta.url).href
  for (const override of [{ VOICE_PROVIDER: 'openai' }, { WRITING_PROVIDER: 'openai' }, { WRITING_PROVIDER: 'claude' },
    { VOICE_EXTERNAL_APPROVED: 'true' }, { WRITING_EXTERNAL_APPROVED: 'true' }, { RELEASE_8_LOCAL: 'false' },
    { NODE_ENV: 'production' }, { RELEASE_5_LOCAL: 'true' }, { SMS_PROVIDER: 'twilio' },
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
    assert.deepEqual(await check('/site-mode'), { publicOnly: false, bookingPreview: true, clinicalPreview: true, photoPreview: true, messagingPreview: true, shopPreview: true, paymentPreview: true, assistantPreview: true })
    const patient = await session('casey@example.test')
    const other = await session('taylor@example.test')
    const staff = await session('staff@example.test', true)
    const id = (await check('/account/profile', patient)).id
    const basePath = '/admin/patients/' + id
    const start = '/admin/patient-messages/patients/' + id + '/conversation'
    await check(start, staff, 409, {})
    await verifiedPatient(prisma, 'casey@example.test', true)
    const { id: thread } = await check(start, staff, 201, {})
    const adminThread = '/admin/patient-messages/conversations/' + thread
    const voice = adminThread + '/voice'
    await check(voice, patient, 403)
    await check(voice, { ...staff, id: other.id }, 409)
    assert.equal((await check(voice, staff)).mode, 'mock')
    const target = '/admin/writing/scribe'
    const visit = await prisma.visitRecord.create({ data: {
      patientProfileId: id, adminId: staff.id, visitDate: new Date('2026-12-12'),
      reason: 'Synthetic visit', skinAssessment: '', treatment: '', progress: '', recommendations: '',
    } })
    const scope = { context: 'visit', patientId: id, id: visit.id }
    await check(target, staff, 204, scope)
    await check(target, patient, 403, scope)
    await check(target, staff, 404, { ...scope, patientId: (await check('/account/profile', other)).id })
    await check(target, staff, 400, { ...scope, privateNote: 'Never transmit notes' })
    await check(target, staff, 204, { context: 'message', id: thread })
    await check(target, staff, 204, { context: 'plan', patientId: id })
    const { decodeMockWriting, writeSuggestion } = await import('../dist/services/writing.js')
    const source = 'No change on May 2.'
    for (const extra of [' New diagnosis.', ' Use 5 mg.', ' Additional observation.']) {
      await assert.rejects(writeSuggestion({ ...scope, action: 'grammar', language: 'en', text: source },
        new AbortController().signal, { suggest: async () => ({ suggestion: source + extra }) }),
        { code: 'WRITING_UNEXPECTED' })
      assert.throws(() => decodeMockWriting({ output_text: source + extra }, source))
      assert.throws(() => decodeMockWriting({ content: [{ type: 'text', text: source + extra }] }, source))
    }
    const result = await check('/admin/writing/suggestions', staff, 200,
      { ...scope, text: 'We is checking 2 ml on May 1.', action: 'grammar' })
    assert.equal(result.suggestion, 'We are checking 2 ml on May 1.')
    for (const [action, text, expected] of [
      ['shorter', 'Just to let you know, check tomorrow.', 'check tomorrow.'],
      ['clarity', 'In order to review', 'to review'],
      ['professional', 'Hi there', 'Hello there'], ['friendly', 'Hello there', 'Hi there'],
      ['english', 'Здравствуйте, запись подтверждена.', 'Hello, your appointment is confirmed.'],
      ['russian', 'Hello, your appointment is confirmed.', 'Здравствуйте, запись подтверждена.'],
    ]) {
      const suggestion = await writeSuggestion({ ...scope, action, language: 'auto', text }, new AbortController().signal)
      assert.equal(suggestion.suggestion, expected)
    }
    assert.equal(await prisma.accessEvent.count({ where: { actor: staff.id, action: 'SCRIBE_REVIEW', target: id } }), 2)
    assert.equal((await prisma.visitRecord.findUniqueOrThrow({ where: { id: visit.id } })).reason, visit.reason)
    assert.equal(await prisma.message.count({ where: { conversationId: thread } }), 0)
  } finally {
    server.closeAllConnections()
    server.close()
    await closeRateLimits()
    await prisma.$disconnect()
  }
})
