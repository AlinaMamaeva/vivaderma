import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { configureMockAccountEmail, fixtureFetch } from './helpers/registration-client.mjs'

test('Release 4: clinical access, linking, publication and routine isolation', async () => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.pathname, '/functional_release4')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.href, process.env.DATABASE_URL)
  const origin = 'https://localhost:5173'
  const secret = () => randomBytes(32).toString('hex')
  configureMockAccountEmail(origin)
  Object.assign(process.env, {
    RELEASE_4_LOCAL: 'true', AUTH_JWT_SECRET: secret(), RATE_LIMIT_SECRET: secret(),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin, PRIVATE_PHOTO_WRITES: 'paused',
  })
  const config = new URL('../dist/config/environment.js', import.meta.url).href
  for (const override of [{ NODE_ENV: 'production' }, { RELEASE_3_LOCAL: 'true' }, { STAFF_PORTAL_ONLY: 'true' },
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
    assert.deepEqual(await check('/site-mode'), { publicOnly: false, bookingPreview: true, clinicalPreview: true })
    const patient = await session('casey@example.test')
    const other = await session('taylor@example.test')
    const staff = await session('staff@example.test', true)
    const id = (await check('/account/profile', patient)).id
    const basePath = '/admin/patients/' + id
    const security = '/auth/security'
    const invites = basePath + '/invitations'
    const { deriveAccountToken } = await import('../dist/services/account-email.js')
    for (const route of ['/account/visits', '/account/care-plans', '/account/routine']) {
      await check(route, null, 401)
      await check(route, staff, 403)
      assert.equal((await check(route, patient, 403)).error.code, 'IDENTITY_VERIFICATION_REQUIRED')
    }
    await check(basePath + '/visits', other, 403)
    for (const path of ['/account/photos', '/account/messages/conversation', '/admin/patient-messages/patients',
      '/notifications', '/admin/writing', '/admin/orders', '/shop', '/cart', '/checkout', basePath + '/photos',
      basePath + '/photo-submissions', '/admin/patient-messages/conversations/' + id + '/voice']) {
      await check(path, staff, 404)
      await check(path, patient, 404)
    }
    await check(basePath + '/photos', staff, 404, {})
    await check('/account/messages/verify-code', patient, 404, {})
    await check('/admin/writing/suggest', staff, 404, {})
    await check(invites, staff, 201, {})
    const invite = await prisma.accountAction.findFirstOrThrow({ where: { patientId: id, kind: 'INVITE' } })
    const token = deriveAccountToken(invite.id, invite.kind)
    const accept = security + '/invitations/accept'
    await check(accept, other, 400, { token })
    await check(accept, patient, 204, { token })
    await check('/account/visits', patient, 403)
    const { code } = await check(security + '/invitations/' + invite.id + '/code', patient, 200, {})
    const link = invites + '/' + invite.id + '/link'
    await check(link, staff, 400, { code, confirmedIdentity: false })
    await check(link, staff, 204, { code, confirmedIdentity: true })
    assert.equal((await check(security + '/settings', patient)).identityVerified, true)
    const { today } = await check('/account/routine', patient)
    const visit = { appointmentId: null, visitDate: today, reason: 'Example consultation', skinAssessment: 'Synthetic observation',
      treatment: 'Sample treatment', progress: 'Demo baseline', recommendations: 'Review the sample plan',
      followUpDate: null, privateNote: 'Private synthetic note' }
    const visits = basePath + '/visits'
    const first = await check(visits, staff, 201, visit)
    await check(visits, staff, 201, { ...visit, reason: 'Unpublished example' })
    assert.deepEqual(await check('/account/visits', patient), [])
    await check(visits + '/' + first.id + '/publish', staff, 204, {})
    const records = await check('/account/visits', patient)
    assert.equal(records.length, 1)
    assert.doesNotMatch(JSON.stringify(records), /Private synthetic|privateNote|adminId|patientProfileId|Unpublished/)
    assert.equal((await check(visits, staff)).items.length, 2)
    const plans = basePath + '/care-plans'
    const step = product => ({ product, frequency: 'Daily', amount: 'Sample amount', instructions: 'Demo step only' })
    for (const title of ['Previous example plan', 'Current example plan', 'Unpublished plan']) {
      const plan = await check(plans, staff, 201, { title, visitRecordId: first.id, instructions: 'Synthetic plan',
        precautions: 'For testing only', morning: [step('Mock cleanser'), step('Mock moisturizer')],
        evening: [step('Mock wash'), step('Mock cream')] })
      if (title !== 'Unpublished plan') await check(plans + '/' + plan.id + '/publish', staff, 204, {})
    }
    const history = await check('/account/care-plans', patient)
    assert.deepEqual(history.map(plan => plan.status).sort(), ['ACTIVE', 'ARCHIVED'])
    const day = (await check('/account/routine', patient)).day
    const path = '/account/routine/' + today
    await check(path + '/steps/' + day.steps[0].id, patient, 204, { completed: true }, 'PUT')
    await check(path + '/feedback', patient, 204, { carePlanId: day.plan.id, text: 'Example daily feedback' }, 'PUT')
    const progress = await check(basePath + '/routine-progress?from=' + today + '&to=' + today, staff)
    assert.equal(progress.days[0].counts.all.completed, 1)
    assert.equal(progress.days[0].feedback, 'Example daily feedback')
    await check('/account/visits', other, 403)
    await check('/account/routine', other, 403)
    await check(path + '/feedback', other, 403, { carePlanId: day.plan.id, text: 'Denied' }, 'PUT')
    for (const outcome of ['DENIED', 'AUTHORIZED', 'SUCCESS']) {
      assert.ok(await prisma.accessEvent.count({ where: { outcome, target: id, resource: 'visits_with_private_notes' } }))
    }
    assert.ok(await prisma.accessEvent.count({ where: { actor: staff.id, outcome: 'STEP_REQUIRED' } }))
    // A second independently verified patient must still see none of the first patient's data.
    const otherId = (await check('/account/profile', other)).id
    const second = '/admin/patients/' + otherId + '/invitations'
    await check(second, staff, 201, {})
    const invitation = await prisma.accountAction.findFirstOrThrow({ where: { patientId: otherId, kind: 'INVITE' } })
    await check(accept, other, 204, { token: deriveAccountToken(invitation.id, invitation.kind) })
    const proof = await check(security + '/invitations/' + invitation.id + '/code', other, 200, {})
    await check(second + '/' + invitation.id + '/link', staff, 204, { code: proof.code, confirmedIdentity: true })
    assert.deepEqual(await check('/account/visits', other), [])
    assert.deepEqual(await check('/account/care-plans', other), [])
    assert.equal((await check('/account/routine', other)).day.plan, null)
    await check(path + '/steps/' + day.steps[0].id, other, 409, { completed: true }, 'PUT')
    // Change only this disposable test principal's permissions, checking the live server-side gate.
    await prisma.staffAccess.update({ where: { userId: staff.id }, data: { role: 'CLINICIAN' } })
    await check(visits, staff)
    await check(invites, staff, 403)
    await prisma.staffAccess.update({ where: { userId: staff.id }, data: { role: 'RECEPTIONIST' } })
    await check(visits, staff, 403)
    await check(plans, staff, 403)
    assert.equal(await prisma.notificationJob.count(), 0)
    assert.equal(await prisma.smsJob.count(), 0)
  } finally {
    server.closeAllConnections()
    server.close()
    await closeRateLimits()
    await prisma.$disconnect()
  }
})
