import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { configureMockAccountEmail, fixtureFetch } from './helpers/registration-client.mjs'

test('Release 5: private drafts, timeline, shared references and revocation', async () => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.pathname, '/functional_release5')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.href, process.env.DATABASE_URL)
  const origin = 'https://localhost:5173'
  const secret = () => randomBytes(32).toString('hex')
  configureMockAccountEmail(origin)
  Object.assign(process.env, {
    RELEASE_5_LOCAL: 'true', PATIENT_PHOTO_DIR: resolve('data/release5-private'), AUTH_JWT_SECRET: secret(), RATE_LIMIT_SECRET: secret(),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin, PRIVATE_PHOTO_WRITES: 'integrity-v1',
  })
  const config = new URL('../dist/config/environment.js', import.meta.url).href
  for (const override of [{ NODE_ENV: 'production' }, { RELEASE_3_LOCAL: 'true' }, { STAFF_PORTAL_ONLY: 'true' },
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
    assert.deepEqual(await check('/site-mode'), { publicOnly: false, bookingPreview: true, clinicalPreview: true, photoPreview: true })
    const patient = await session('casey@example.test')
    const other = await session('taylor@example.test')
    const staff = await session('staff@example.test', true)
    const id = (await check('/account/profile', patient)).id
    const basePath = '/admin/patients/' + id
    const photos = basePath + '/photos'
    const submissions = '/account/photo-submissions'
    const gallery = '/account/photos'
    const upload = async (path, actor, fields, color) => {
      const data = new FormData()
      const bytes = await sharp({ create: { width: 96, height: 96, channels: 3, background: color } }).png().toBuffer()
      data.append('photo', new Blob([bytes], { type: 'image/png' }), 'example.png')
      for (const [key, value] of Object.entries(fields)) data.append(key, value)
      const response = await fetch(base + path, { method: 'POST', headers: { origin, cookie: actor.cookie }, body: data })
      assert.equal(response.status, 201)
      return (await response.json()).id
    }
    for (const path of [gallery, submissions]) {
      await check(path, null, 401)
      assert.equal((await check(path, patient, 403)).error.code, 'IDENTITY_VERIFICATION_REQUIRED')
    }
    await verifiedPatient(prisma, 'casey@example.test', true)
    await verifiedPatient(prisma, 'taylor@example.test', true)
    await check(photos, patient, 403)
    const first = await upload(photos, staff, { photoDate: '2026-01-10', type: 'BEFORE', angle: 'FRONT' }, '#abcdef')
    const url = gallery + '/' + first + '/content'
    const staffUrl = photos + '/' + first + '/content'
    await check(url, patient, 404)
    await check(staffUrl, staff)
    await check(photos + '/' + first + '/publish', staff, 204, {})
    const image = await call(url, patient)
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('content-type'), 'image/webp')
    assert.equal(image.headers.get('cache-control'), 'private, no-store')
    assert.equal(image.headers.get('cross-origin-resource-policy'), 'same-origin')
    const { matches } = await import('../dist/storage/private.js')
    const row = await prisma.patientPhoto.findUniqueOrThrow({ where: { id: first } })
    assert.ok(matches(row.storageKey, Buffer.from(await image.arrayBuffer())))
    await check(url, other, 404)
    await check(url, null, 401)
    await check('/photos/' + first + '/content', null, 404)
    const submitted = await upload(submissions, patient, { angle: 'LEFT_SIDE', comments: 'Private example' }, '#123abc')
    const review = basePath + '/photo-submissions/' + submitted
    await check(submissions + '/' + submitted + '/content', other, 404)
    await check(review + '/add-to-timeline', staff, 409, {})
    await check(review + '/review', staff, 204, {})
    assert.equal((await check(gallery, patient)).length, 1)
    await check(review + '/add-to-timeline', staff, 204, {})
    const timeline = await check(gallery, patient)
    assert.equal(timeline.length, 2)
    assert.doesNotMatch(JSON.stringify(timeline), /Private example|storageKey|imageHash|adminId/)
    const promoted = timeline.find(item => item.source === 'PATIENT')
    const own = await call(submissions + '/' + submitted + '/content', patient)
    const published = await call(gallery + '/' + promoted.id + '/content', patient)
    assert.equal(own.status, 200)
    assert.equal(published.status, 200)
    assert.ok(Buffer.from(await own.arrayBuffer()).equals(Buffer.from(await published.arrayBuffer())))
    const { reconcile } = await import('../dist/storage/reconcile.js')
    const { patientPhotoStorage } = await import('../dist/storage/patient-photos.js')
    const rows = await prisma.patientPhoto.findMany()
    const source = await prisma.patientPhotoSubmission.findUniqueOrThrow({ where: { id: submitted } })
    const refs = rows.map(item => ({ key: item.storageKey, owner: item.patientProfileId, hash: null, linked: true }))
    refs.push({ key: source.storageKey, owner: source.patientProfileId, hash: source.imageHash,
      linked: rows.some(item => item.id === source.timelinePhotoId && item.storageKey === source.storageKey) })
    assert.deepEqual(await reconcile(patientPhotoStorage, refs), { references: 3, objects: 2, currentFormat: 2,
      missing: 0, orphan: 0, corrupt: 0, invalid: 0, interrupted: 0, legacyWithoutDigest: 0 })
    for (const path of ['/account/messages/conversation','/notifications','/admin/writing','/admin/orders','/shop',
      '/checkout','/admin/patient-messages/conversations/' + id + '/voice']) await check(path, staff, 404)
    for (const [role, status] of [['CLINICIAN', 200], ['RECEPTIONIST', 403], ['SHOP_MANAGER', 403]]) {
      await prisma.staffAccess.update({ where: { userId: staff.id }, data: { role } })
      await check(staffUrl, staff, status)
      await check(review + '/content', staff, status)
    }
    assert.ok(await prisma.accessEvent.count({ where: { target: first, action: 'READ_OWN_PHOTO', outcome: 'SUCCESS' } }))
    await check('/auth/logout', patient, 204, {})
    await check(url, patient, 401)
    assert.equal(await prisma.notificationJob.count(), 0)
    assert.equal(await prisma.smsJob.count(), 0)
  } finally {
    server.closeAllConnections()
    server.close()
    await closeRateLimits()
    await prisma.$disconnect()
  }
})
