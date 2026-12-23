import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { configureMockAccountEmail, fixtureFetch } from './helpers/registration-client.mjs'

test('Release 3: local-only patient, guest and MFA staff workflows', async t => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.pathname, '/functional_release3')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.href, process.env.DATABASE_URL)
  const browser = process.env.RELEASE3_BROWSER === '1'
    ? await (await import('./helpers/release3-browser.mjs')).localSite(t) : null
  const origin = browser?.origin ?? 'https://localhost:5173'
  const secret = () => randomBytes(32).toString('hex')
  configureMockAccountEmail(origin)
  Object.assign(process.env, {
    RELEASE_3_LOCAL: 'true', AUTH_JWT_SECRET: secret(), RATE_LIMIT_SECRET: secret(),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin, PRIVATE_PHOTO_WRITES: 'paused',
  })
  const config = new URL('../dist/config/environment.js', import.meta.url).href
  for (const override of [{ NODE_ENV: 'production' }, { STAFF_PORTAL_ONLY: 'true' },
    { STRIPE_PAYMENTS_ENABLED: 'true' }, { ACCOUNT_EMAIL_PROVIDER: 'resend' },
    { BACKEND_HOST: '0.0.0.0' }, { PRIVATE_PHOTO_WRITES: 'integrity-v1' }]) {
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(' + JSON.stringify(config) + ')'],
      { env: { ...process.env, ...override }, stdio: 'ignore' })
    assert.equal(probe.status, 1)
  }
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { closeRateLimits } = await import('../dist/middleware/rate-limit.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  const password = secret()
  async function call(path, actor, method = 'GET', data, source = origin) {
    return fixtureFetch(base + path, { method, headers: { origin: source, 'content-type': 'application/json',
      ...(actor && { cookie: actor.cookie, 'x-private-identity': actor.id }) }, body: JSON.stringify(data) })
  }
  async function session(email, admin = false) {
    const fullName = 'Fictional Tester'
    if (admin) await prisma.user.create({ data: { fullName, email, role: 'ADMIN', passwordHash: await hashPassword(password) } })
    const r = await call(admin ? '/auth/login' : '/auth/register', null, 'POST',
      admin ? { email, password } : { fullName, email, password })
    assert.equal(r.status, admin ? 200 : 201)
    const header = r.headers.get('set-cookie')
    assert.ok(['__Host-', 'HttpOnly', 'SameSite=Lax', 'Secure'].every(flag => header.includes(flag)))
    const { user } = await r.json()
    return { id: user.id, cookie: header.split(';')[0] }
  }
  try {
    assert.deepEqual(await (await call('/site-mode')).json(), { publicOnly: false, bookingPreview: true })
    const alice = await session('alice@example.test')
    const bob = await session('bob@example.test')
    const staff = await session('staff@example.test', true)
    for (const path of ['/admin/dashboard','/admin/patients','/admin/orders','/account/photos','/account/messages',
      '/account/routine','/account/treatment-history','/notifications','/shop','/checkout','/cart','/orders','/account/sms']) {
      for (const actor of [alice, staff]) assert.equal((await call(path, actor)).status, 404, path)
    }
    for (const path of ['/stripe','/callbacks','/contact','/auth/staff/manage/' + staff.id,'/account/photos']) {
      assert.equal((await call(path, staff, 'POST', {})).status, 404)
    }
    assert.equal((await call('/account/profile')).status, 401)
    assert.equal((await call('/admin/appointments', alice)).status, 403)
    assert.equal((await call('/account/profile', staff)).status, 403)
    const profile = { fullName: 'Synthetic Alice', phone: '2125550101' }
    assert.equal((await call('/account/profile', alice, 'PATCH', profile, 'https://outside.example.test')).status, 403)
    assert.equal((await call('/account/profile', alice, 'PATCH', profile)).status, 200)
    assert.equal((await (await call('/account/profile', alice)).json()).fullName, profile.fullName)
    assert.notEqual((await (await call('/account/profile', bob)).json()).fullName, profile.fullName)
    assert.equal((await call('/auth/security/settings', alice)).status, 200)
    assert.equal((await call('/auth/security/settings', { ...alice, id: bob.id })).status, 409)
    const { days, timeZone } = await (await call('/appointments/availability?treatmentId=customized')).json()
    const day = days.find(d => d.slots.filter(s => s.available).length >= 6)
    const slots = day.slots.filter(s => s.available)
    const payload = { treatmentId: 'customized', date: day.date, startsAt: slots[0].startsAt,
      clientName: profile.fullName, phone: profile.phone, email: 'bob@example.test' }
    assert.equal((await call('/appointments', alice, 'POST', payload, 'https://outside.example.test')).status, 403)
    const race = await Promise.all([1,2].map(() => call('/appointments', alice, 'POST', payload)))
    assert.deepEqual(race.map(r => r.status).sort(), [201,409])
    const booked = await race.find(r => r.status === 201).json()
    assert.equal(booked.timeZone, timeZone)
    assert.equal(booked.status, 'PENDING')
    const guest = await call('/appointments', null, 'POST', { ...payload, startsAt: slots.at(-1).startsAt })
    assert.equal(guest.status, 201)
    const history = async person => (await call('/account/appointments?period=upcoming', person)).json()
    assert.deepEqual((await history(alice)).items.map(a => a.id), [booked.id])
    assert.equal((await history(bob)).total, 0)
    if (browser) await browser.verify(app, password, staff.cookie)
    const path = '/admin/appointments/' + booked.id
    assert.equal((await call(path, staff)).status, 200)
    assert.equal((await call(path + '/status', staff, 'PATCH', { status: 'COMPLETED' })).status, 409)
    assert.equal((await call(path + '/status', staff, 'PATCH', { status: 'CONFIRMED' })).status, 204)
    assert.equal((await history(alice)).items[0].status, 'CONFIRMED')
    assert.equal((await call(path + '/schedule', staff)).status, 200)
    const newTime = { date: day.date, startsAt: slots[Math.floor(slots.length / 2)].startsAt }
    assert.equal((await call(path + '/schedule', staff, 'PATCH', newTime)).status, 204)
    assert.equal(Date.parse((await history(alice)).items[0].startsAt), Date.parse(newTime.startsAt))
    assert.equal((await call(path + '/status', staff, 'PATCH', { status: 'CANCELLED' })).status, 204)
    assert.equal((await history(alice)).total, 0)
    assert.equal((await call('/auth/logout', alice, 'POST', {})).status, 204)
    assert.equal((await call('/account/profile', alice)).status, 401)
    assert.equal(await prisma.smsJob.count(), 0)
    assert.equal(await prisma.notificationJob.count(), 0)
  } finally {
    server.closeAllConnections()
    server.close()
    await closeRateLimits()
    await prisma.$disconnect()
  }
})
