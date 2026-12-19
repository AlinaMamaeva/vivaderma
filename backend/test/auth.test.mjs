import { registerFixture, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { staffFetch } from './helpers/staff-client.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('authentication, session revocation, CSRF, and role permissions', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Set AUTH_TEST_DATABASE_URL to a disposable, migrated test database.')
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL,
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'true',
    CORS_ORIGINS: origin,
  })

  configureMockAccountEmail(origin)
  const { default: express } = await import('express')
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { requireAuth, requireRole } = await import('../dist/middleware/auth.js')
  const { handleError } = await import('../dist/middleware/errors.js')
  const testApp = express()
  testApp.get('/test/admin', requireAuth, requireRole('ADMIN'), (_req, res) => res.sendStatus(204))
  testApp.get('/test/patient', requireAuth, requireRole('PATIENT'), (_req, res) => res.sendStatus(204))
  testApp.use(app)
  testApp.use(handleError)
  const server = testApp.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const identifier = randomUUID()
  const password = randomBytes(20).toString('hex')
  const patient = { fullName: 'Synthetic Patient', email: `patient-${identifier}@example.test`, password }
  const admin = { name: 'Synthetic Administrator', email: `admin-${identifier}@example.test`, password: randomBytes(20).toString('hex') }

  function post(path, payload, cookie, requestOrigin = origin) {
    return staffFetch(base + '/api/auth/' + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(requestOrigin ? { Origin: requestOrigin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(payload),
    })
  }

  function get(path, cookie) {
    return staffFetch(base + path, { headers: cookie ? { Cookie: cookie } : {} })
  }

  function seed(email = admin.email, allowedToFail = false) {
    const env = { ...process.env, ADMIN_FULL_NAME: admin.name, ADMIN_EMAIL: email, ADMIN_PASSWORD: admin.password }
    try {
      execFileSync(process.execPath, [fileURLToPath(new URL('../dist/scripts/seed-admin.js', import.meta.url))], { env, stdio: 'pipe' })
      return 0
    } catch (error) {
      if (!allowedToFail) throw error
      return error.status
    }
  }

  function sessionCookie(response) {
    const cookie = response.headers.get('set-cookie')
    assert.match(cookie, /^__Host-vivaderma-session=/)
    assert.match(cookie, /; Path=\//i)
    assert.match(cookie, /; HttpOnly/i)
    assert.match(cookie, /; Secure/i)
    assert.match(cookie, /; SameSite=Lax/i)
    assert.doesNotMatch(cookie, /; Domain=/i)
    return cookie.split(';')[0]
  }

  try {
    assert.equal((await get('/api/auth/me')).status, 401)
    assert.equal((await get('/test/admin')).status, 401)
    assert.equal((await post('register', patient, undefined, 'https://untrusted.example.test')).status, 403)
    assert.equal((await post('register', patient, undefined, null)).status, 403)
    assert.equal((await post('register', { ...patient, role: 'ADMIN' })).status, 400)
    assert.equal((await post('register', { ...patient, password: 'é'.repeat(37) })).status, 400)

    const registered = await registerFixture(base + '/api/auth/register', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...patient, email: patient.email.toUpperCase() }) })
    assert.equal(registered.status, 201)
    const originalCookie = sessionCookie(registered)
    const { user } = await registered.json()
    assert.deepEqual(user, { id: user.id, fullName: patient.fullName, email: patient.email, role: 'PATIENT', emailVerifiedAt: user.emailVerifiedAt })
    assert.ok(user.emailVerifiedAt)
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    assert.match(stored.passwordHash, /^\$2[ab]\$12\$/)
    assert.notEqual(stored.passwordHash, password)
    const existingRequest = await post('register', { email: patient.email })
    const unusedRequest = await post('register', { email: 'unused-' + identifier + '@example.test' })
    assert.equal(existingRequest.status, 202)
    assert.equal(unusedRequest.status, 202)
    assert.deepEqual(await existingRequest.json(), await unusedRequest.json())
    assert.equal(existingRequest.headers.has('set-cookie'), false)

    const wrong = await post('login', { email: patient.email, password: admin.password })
    const nonexistent = await post('login', { email: `unknown-${identifier}@example.test`, password })
    assert.equal(wrong.status, 401)
    assert.equal(nonexistent.status, 401)
    assert.deepEqual(await wrong.json(), await nonexistent.json())

    const loggedIn = await post('login', { email: patient.email, password })
    assert.equal(loggedIn.status, 200)
    const patientCookie = sessionCookie(loggedIn)
    const me = await get('/api/auth/me', patientCookie)
    assert.deepEqual(await me.json(), { user })
    const [jwtHeader, jwtPayload, jwtSignature] = patientCookie.split('.')
    const fakeSignature = (jwtSignature[0] === 'a' ? 'b' : 'a') + jwtSignature.slice(1)
    assert.equal((await get('/api/auth/me', [jwtHeader, jwtPayload, fakeSignature].join('.'))).status, 401)
    assert.equal((await get('/test/admin', patientCookie)).status, 403)
    assert.equal((await get('/test/patient', patientCookie)).status, 204)
    assert.equal((await post('logout', {}, patientCookie, 'https://untrusted.example.test')).status, 403)
    assert.equal((await get('/api/auth/me', patientCookie)).status, 200)
    const logout = await post('logout', {}, patientCookie)
    assert.equal(logout.status, 204)
    assert.match(logout.headers.get('set-cookie'), /; Expires=Thu, 01 Jan 1970/i)
    assert.equal((await get('/api/auth/me', patientCookie)).status, 401)
    assert.equal((await get('/api/auth/me', originalCookie)).status, 200)

    assert.equal(seed(patient.email, true), 1)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role, 'PATIENT')
    assert.equal(seed(), 0)
    assert.equal(seed(), 0)
    const adminLogin = await post('login', { email: admin.email, password: admin.password })
    assert.equal(adminLogin.status, 200)
    const adminCookie = sessionCookie(adminLogin)
    assert.equal((await adminLogin.json()).user.role, 'ADMIN')
    assert.equal((await get('/test/admin', adminCookie)).status, 204)
    assert.equal((await get('/test/patient', adminCookie)).status, 403)
    await prisma.authSession.updateMany({ where: { user: { email: admin.email } }, data: { expiresAt: new Date(0) } })
    assert.equal((await get('/api/auth/me', adminCookie)).status, 401)

    let rateLimited = false
    for (let i = 0; i < 13; i++) {
      const response = await post('login', {})
      if (response.status === 429) {
        assert.ok(Number(response.headers.get('retry-after')) > 0)
        rateLimited = true
        break
      }
      assert.equal(response.status, 400)
    }
    assert.ok(rateLimited)

    for (const path of ['/api/health', '/api/treatments']) {
      assert.equal((await get(path)).status, 200)
    }
  } finally {
    await new Promise(resolve => server.close(resolve))
    try {
      await prisma.patientProfile.deleteMany({ where: { user: { email: patient.email } } })
      await prisma.user.deleteMany({ where: { email: { in: [patient.email, admin.email] } } })
    } finally {
      await prisma.$disconnect()
    }
  }
})
