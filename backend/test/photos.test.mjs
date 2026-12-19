import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import { startPhotoBackend, waitForPhotoReadiness, photoBackendFetch } from './helpers/photo-server.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { once } from 'node:events'
import test from 'node:test'
import sharp from 'sharp'

test('private uploads validate images and enforce publication, associations, and ownership', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Set AUTH_TEST_DATABASE_URL to a disposable, migrated database.')
  const origin = 'https://vivaderma.example.test'
  const directory = await mkdtemp('/tmp/vivaderma-photo-test-')
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL,
    PATIENT_PHOTO_DIR: directory,
    PRIVATE_PHOTO_WRITES: 'integrity-v1',
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'true',
    CORS_ORIGINS: origin,
    RESEND_API_KEY: '',
    TWILIO_AUTH_TOKEN: '',
  })
  configureMockAccountEmail(origin)
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const tag = randomUUID()
  const emails = ['admin', 'owner', 'other'].map((role) => role + '-' + tag + '@example.test')
  const password = randomBytes(20).toString('hex')
  const profileIds = []
  let adminId
  let backend

  async function start(env = process.env) {
    backend = await startPhotoBackend(env)
  }

  async function stop() {
    if (!backend) return
    await backend.stop()
    backend = undefined
  }

  function request(path, { method = 'GET', data, cookie, requestOrigin = origin, signal } = {}) {
    const multipart = data instanceof FormData
    const current = backend
    return fixtureFetch(current.base + path, {
      method, signal, headers: {
        Origin: requestOrigin,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data && !multipart ? { 'Content-Type': 'application/json' } : {}),
      },
      body: multipart ? data : data ? JSON.stringify(data) : undefined,
    }, (url, options) => photoBackendFetch(current, url, options))
  }

  async function signIn(path, data, status) {
    const response = await request('/auth/' + path, { method: 'POST', data })
    assert.equal(response.status, status)
    return response.headers.get('set-cookie').split(';')[0]
  }

  function form(bytes, fields = {}, mime = 'image/jpeg') {
    const result = new FormData()
    result.append('photo', new Blob([bytes], { type: mime }), '../../fake-patient-image.jpg')
    for (const [name, value] of Object.entries({
      photoDate: '2026-12-11', type: 'PROGRESS', angle: 'FRONT', description: 'Fictional progress photo.', ...fields,
    })) result.append(name, value)
    return result
  }

  try {
    ;({ id: adminId } = await prisma.user.create({
      data: { fullName: 'Fictional Admin', email: emails[0], role: 'ADMIN', passwordHash: await hashPassword(password) },
      select: { id: true },
    }))
    // A competing listener cannot supply readiness or steal the test's bound port.
    // The backend gets its port directly from the OS and identifies each response.
    let competingHits = 0
    const competing = createServer((_req, res) => {
      competingHits++
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"status":"ok","database":"connected"}')
    })
    competing.listen(0, '127.0.0.1')
    await once(competing, 'listening')
    const competingPort = competing.address().port
    try {
      await assert.rejects(startPhotoBackend({ ...process.env, BACKEND_PORT: 'invalid' }), /Test photo backend .*before binding|failed to start/)
      await start({ ...process.env, BACKEND_PORT: String(competingPort) })
      assert.notEqual(backend.port, competingPort)
      assert.equal(competingHits, 0)
      await assert.rejects(waitForPhotoReadiness(backend.child, { port: competingPort, instance: backend.instance }), /readiness identity mismatch/)
      assert.equal(competingHits, 1)
    } finally {
      await new Promise(resolve => competing.close(resolve))
    }
    const admin = await signIn('login', { email: emails[0], password }, 200)
    const owner = await signIn('register', { fullName: 'Fictional Owner', email: emails[1], password }, 201)
    const other = await signIn('register', { fullName: 'Fictional Other', email: emails[2], password }, 201)
    const { id: ownerId } = await (await request('/account/profile', { cookie: owner })).json()
    const { id: otherId } = await (await request('/account/profile', { cookie: other })).json()
    profileIds.push(ownerId, otherId)
    const visitFields = {
      adminId, visitDate: new Date('2026-11-20'), reason: 'Fictional visit',
      skinAssessment: '', treatment: '', progress: '', recommendations: '',
    }
    const ownVisit = await prisma.visitRecord.create({
      data: { ...visitFields, patientProfileId: ownerId, status: 'PUBLISHED', publishedAt: new Date() },
    })
    const otherVisit = await prisma.visitRecord.create({ data: { ...visitFields, patientProfileId: otherId } })
    const adminPath = '/admin/patients/' + ownerId + '/photos'
    const upload = (data, cookie = admin) => request(adminPath, { method: 'POST', data, cookie })
    const source = sharp({ create: { width: 96, height: 72, channels: 3, background: '#ceb594' } })
    const jpeg = await source.clone().withExif({ IFD0: { Artist: 'Synthetic source marker' } }).jpeg().toBuffer()
    assert.ok((await sharp(jpeg).metadata()).exif)
    const png = await source.clone().png().toBuffer()
    const webp = await source.clone().webp().toBuffer()

    const ownSubmissions = '/account/photo-submissions'
    const adminSubmissions = '/admin/patients/' + ownerId + '/photo-submissions'
    const submissionForm = (bytes = jpeg, fields = {}) => {
      const result = new FormData()
      result.set('photo', new Blob([bytes], { type: 'image/jpeg' }), 'fictional-photo.jpg')
      for (const [name, value] of Object.entries({ angle: 'LEFT_SIDE', comments: 'Fictional private comment.', ...fields })) result.set(name, value)
      return result
    }
    const submit = (cookie = owner, data = submissionForm(), requestOrigin = origin) =>
      request(ownSubmissions, { method: 'POST', data, cookie, requestOrigin })
    // Explicit legacy unverified patient fixture preserves H4 denial coverage.
    await prisma.user.update({ where: { email: emails[1] }, data: { emailVerifiedAt: null } })
    const unverified = await submit()
    assert.equal(unverified.status, 403)
    assert.equal((await unverified.json()).error.code, 'EMAIL_VERIFICATION_REQUIRED')
    await verifiedPatient(prisma, emails[1])
    const unidentified = await submit()
    assert.equal(unidentified.status, 403)
    assert.equal((await unidentified.json()).error.code, 'IDENTITY_VERIFICATION_REQUIRED')
    await verifiedPatient(prisma, emails[1], true)
    await verifiedPatient(prisma, emails[2], true)

    assert.equal((await upload(form(jpeg), owner)).status, 403)
    assert.equal((await request(adminPath, { method: 'POST', data: form(jpeg) })).status, 401)
    assert.equal((await request(adminPath, { method: 'POST', cookie: admin, data: form(jpeg), requestOrigin: 'https://untrusted.example.test' })).status, 403)
    assert.equal((await upload(form(jpeg, { visitRecordId: otherVisit.id }))).status, 400)
    assert.equal((await upload(form(jpeg, { angle: 'INVALID' }))).status, 400)
    assert.equal((await upload(form(Buffer.from('<svg/>')))).status, 415)
    assert.equal((await upload(form(jpeg.subarray(0, 12)))).status, 400)
    assert.equal((await upload(form(Buffer.alloc(8 * 1024 * 1024 + 1)))).status, 413)
    const tooWide = await sharp({ create: { width: 6001, height: 1, channels: 3, background: '#fff' } }).png().toBuffer()
    assert.equal((await upload(form(tooWide))).status, 400)
    assert.deepEqual(await readdir(directory), [])

    const saved = []
    for (const [bytes, mime] of [[jpeg, 'image/jpeg'], [png, 'image/png'], [webp, 'image/webp']]) {
      const response = await upload(form(bytes, { visitRecordId: ownVisit.id }, mime))
      assert.equal(response.status, 201)
      saved.push((await response.json()).id)
    }
    const [id] = saved
    const retry = await upload(form(jpeg, { visitRecordId: ownVisit.id }))
    assert.equal((await retry.json()).id, id)
    const adminContent = adminPath + '/' + id + '/content'
    const content = '/account/photos/' + id + '/content'
    const listed = await (await request(adminPath, { cookie: admin })).json()
    assert.equal(listed.items.length, 3)
    assert.equal(listed.items[0].status, 'DRAFT')
    assert.doesNotMatch(JSON.stringify(listed), /storageKey|\.webp|adminId/)
    assert.deepEqual(await (await request('/account/photos', { cookie: owner })).json(), [])
    assert.equal((await request(content, { cookie: owner })).status, 404)
    assert.equal((await request(adminContent, { cookie: owner })).status, 403)
    assert.equal((await request('/admin/patients/' + otherId + '/photos/' + id + '/content', { cookie: admin })).status, 404)
    assert.equal((await request(adminContent, { cookie: admin })).status, 200)
    assert.equal((await request(adminPath + '/' + id + '/publish', { method: 'POST', cookie: owner })).status, 403)
    assert.equal((await request(adminPath + '/' + id + '/publish', { method: 'POST', cookie: admin })).status, 204)
    assert.equal((await request(adminPath + '/' + id + '/publish', { method: 'POST', cookie: admin })).status, 409)
    assert.equal((await request(content)).status, 401)
    assert.equal((await request(content, { cookie: other })).status, 404)
    assert.equal((await request('/account/photos/..%2f..%2fdata/content', { cookie: owner })).status, 400)

    const previousBackend = backend
    await stop()
    await assert.rejects(waitForPhotoReadiness(previousBackend.child, previousBackend), /exited before readiness/)
    await start()
    const visible = await (await request('/account/photos', { cookie: owner })).json()
    assert.equal(visible.length, 1)
    assert.equal(visible[0].id, id)
    assert.equal(visible[0].visitDate.slice(0, 10), '2026-11-20')
    assert.deepEqual(await (await request('/account/photos', { cookie: other })).json(), [])
    const image = await request(content, { cookie: owner })
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('content-type'), 'image/webp')
    assert.match(image.headers.get('cache-control'), /no-store/)
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff')
    const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata()
    assert.equal(metadata.format, 'webp')
    assert.equal(metadata.exif, undefined)
    assert.equal(metadata.xmp, undefined)
    for (const file of await readdir(directory)) {
      assert.match(file, /^[A-Za-z0-9_-]{64}$/)
      assert.equal((await stat(join(directory, file))).mode & 0o777, 0o600)
    }
    const audit = await prisma.adminStatusChange.findMany({ where: { adminId, resource: 'PATIENT_PHOTO' } })
    assert.equal(audit.length, 4)
    assert.ok(audit.some((entry) => entry.nextStatus === 'PUBLISHED' && entry.recordId === id))
    assert.doesNotMatch(JSON.stringify(audit), /Fictional progress photo/)

    assert.equal((await submit(admin)).status, 403)
    assert.equal((await submit(owner, submissionForm(jpeg, { patientId: otherId }))).status, 400)
    assert.equal((await submit(owner, submissionForm(), 'https://untrusted.example.test')).status, 403)
    assert.equal((await submit(owner, submissionForm(Buffer.from('<svg/>')))).status, 415)
    assert.equal((await submit(owner, submissionForm(Buffer.alloc(8 * 1024 * 1024 + 1)))).status, 413)
    assert.equal((await submit(owner, submissionForm(tooWide))).status, 400)

    const attempts = await Promise.all([submit(), submit()])
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 201])
    const [first, second] = await Promise.all(attempts.map((response) => response.json()))
    const submissionId = first.id
    assert.equal(second.id, submissionId)
    assert.equal((await readdir(directory)).length, 4)
    const { items: alerts } = await (await request('/notifications', { cookie: admin })).json()
    const submittedAlerts = alerts.filter(({ type }) => type === 'PATIENT_PHOTO_SUBMITTED')
    assert.equal(submittedAlerts.length, 1)
    assert.equal(submittedAlerts[0].href, '/admin/patients/' + ownerId + '/photos#patient-submitted-photos')
    assert.doesNotMatch(JSON.stringify(submittedAlerts), /Fictional private comment/)

    const ownImage = ownSubmissions + '/' + submissionId + '/content'
    const adminRecord = adminSubmissions + '/' + submissionId
    assert.equal((await request(ownImage)).status, 401)
    assert.equal((await request(ownImage, { cookie: other })).status, 404)
    assert.equal((await request(adminRecord + '/content', { cookie: owner })).status, 403)
    assert.equal((await request('/admin/patients/' + otherId + '/photo-submissions/' + submissionId + '/content', { cookie: admin })).status, 404)
    const submissionImage = await request(ownImage, { cookie: owner })
    assert.equal(submissionImage.status, 200)
    assert.match(submissionImage.headers.get('cache-control'), /no-store/)
    const submissionMetadata = await sharp(Buffer.from(await submissionImage.arrayBuffer())).metadata()
    assert.equal(submissionMetadata.exif, undefined)
    assert.equal(submissionMetadata.xmp, undefined)
    const history = async () => (await (await request(ownSubmissions, { cookie: owner })).json())[0]
    const timeline = async () => (await (await request('/account/photos', { cookie: owner })).json())
    assert.equal((await history()).status, 'PENDING_REVIEW')
    assert.deepEqual(await (await request(ownSubmissions, { cookie: other })).json(), [])
    assert.doesNotMatch(JSON.stringify(await history()), /storageKey|imageHash|submittedById/)
    assert.equal((await timeline()).length, 1)

    const transition = (action, cookie = admin) => request(adminRecord + '/' + action, { method: 'POST', cookie })
    assert.equal((await transition('add-to-timeline')).status, 409)
    assert.equal((await transition('review', owner)).status, 403)
    assert.equal((await transition('review')).status, 204)
    assert.equal((await history()).status, 'REVIEWED')
    assert.equal((await timeline()).length, 1)
    const promotions = await Promise.all([transition('add-to-timeline'), transition('add-to-timeline')])
    assert.deepEqual(promotions.map(({ status }) => status), [204, 204])
    const promoted = await history()
    assert.equal(promoted.status, 'ADDED_TO_TIMELINE')
    const published = (await timeline()).filter((item) => item.source === 'PATIENT')
    assert.equal(published.length, 1)
    assert.equal(published[0].id, promoted.timelinePhotoId)
    assert.equal(published[0].angle, 'LEFT_SIDE')
    assert.equal(published[0].description, null)
    assert.equal((await request('/account/photos/' + promoted.timelinePhotoId + '/content', { cookie: other })).status, 404)
    assert.equal((await readdir(directory)).length, 4)

    if (process.env.H4_CONTAINER) {
      const { verifyRecovery } = await import('./helpers/private-recovery.mjs')
      await verifyRecovery({ prisma, directory, request, stop, admin, adminId, owner, other,
        adminContent, content, id, upload, form, png, emails, password, draft: saved[1],
        adminRecord, ownImage, sharedId: promoted.timelinePhotoId, submissionId })
    }
  } finally {
    try {
      await stop()
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.patientPhotoSubmission.deleteMany({ where: { patientProfileId: { in: profileIds } } })
      await prisma.patientPhoto.deleteMany({ where: { patientProfileId: { in: profileIds } } })
      await prisma.visitRecord.deleteMany({ where: { patientProfileId: { in: profileIds } } })
      await prisma.patientProfile.deleteMany({ where: { id: { in: profileIds } } })
      await prisma.user.deleteMany({ where: { email: { in: emails } } })
    } finally {
      await prisma.$disconnect()
      await rm(directory, { recursive: true, force: true })
    }
  }
})
