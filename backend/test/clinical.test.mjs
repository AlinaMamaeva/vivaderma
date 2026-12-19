import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('clinical publication privacy, historical versions, and concurrent care plans', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Set AUTH_TEST_DATABASE_URL to a disposable, migrated database.')
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL,
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'true',
    CORS_ORIGINS: origin,
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`
  const tag = randomUUID()
  const emails = ['admin', 'patient', 'other'].map((role) => role + '-' + tag + '@example.test')
  const password = randomBytes(20).toString('hex')
  let adminId
  const profiles = []
  let appointmentId

  function request(path, { method = 'GET', data, cookie, requestOrigin = origin } = {}) {
    return fixtureFetch(base + path, {
      method, headers: {
        Origin: requestOrigin,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    })
  }

  async function json(path, options = {}, status = 200) {
    const response = await request(path, options)
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }

  async function signIn(path, data, status) {
    const response = await request('/auth/' + path, { method: 'POST', data })
    assert.equal(response.status, status)
    return response.headers.get('set-cookie').split(';')[0]
  }

  try {
    const staff = await prisma.user.create({
      data: { fullName: 'Fictional Clinician', email: emails[0], role: 'ADMIN', passwordHash: await hashPassword(password) },
      select: { id: true },
    })
    adminId = staff.id
    const admin = await signIn('login', { email: emails[0], password }, 200)
    const owner = await signIn('register', { fullName: 'Fictional Patient', email: emails[1], password }, 201)
    const other = await signIn('register', { fullName: 'Fictional Other Patient', email: emails[2], password }, 201)
    await verifiedPatient(prisma, emails[1], true)
    await verifiedPatient(prisma, emails[2], true)
    const { id: patientId } = await json('/account/profile', { cookie: owner })
    profiles.push(patientId)
    const { id: otherId } = await json('/account/profile', { cookie: other })
    profiles.push(otherId)
    const appointment = await prisma.appointment.create({
      data: {
        patientProfileId: otherId, treatmentId: 'customized', treatmentName: 'Customized Facial', treatmentDuration: 60, treatmentPriceCents: 18000, appointmentDate: new Date('1999-12-31'),
        startsAt: new Date('1999-12-31T14:00:00Z'), endsAt: new Date('1999-12-31T15:00:00Z'),
        clientName: 'Fictional Other Patient', email: emails[2], phone: '2125550101', status: 'CANCELLED',
      }, select: { id: true },
    })
    appointmentId = appointment.id
    const prefix = '/admin/patients/' + patientId
    const foreign = '/admin/patients/' + otherId
    const write = (path, data, method = 'POST') => request(path, { data, method, cookie: admin })
    const visit = {
      appointmentId: null, visitDate: '2026-12-11', reason: 'Fictional visit reason', skinAssessment: 'Fictional assessment',
      treatment: 'Fictional treatment', progress: 'Fictional progress', recommendations: 'Fictional recommendation',
      followUpDate: '2027-01-10', privateNote: 'Synthetic private note that must never reach the patient.',
    }

    assert.equal((await request(prefix + '/visits', { cookie: owner })).status, 403)
    assert.equal((await request(prefix + '/care-plans')).status, 401)
    assert.equal((await request('/account/visits', { cookie: admin })).status, 403)
    assert.equal((await request('/account/care-plans')).status, 401)
    assert.equal((await write(prefix + '/visits', { ...visit, appointmentId })).status, 400)
    const first = await json(prefix + '/visits', { method: 'POST', data: visit, cookie: admin }, 201)
    assert.deepEqual(await json('/account/visits', { cookie: owner }), [])
    assert.equal((await write(foreign + '/visits/' + first.id, visit, 'PATCH')).status, 404)
    const draftEdit = { ...visit, recommendations: 'Updated fictional recommendation' }
    assert.equal((await write(prefix + '/visits/' + first.id, draftEdit, 'PATCH')).status, 200)
    assert.equal((await json(prefix + '/visits', { cookie: admin })).items[0].privateNote.content, visit.privateNote)
    assert.equal((await write(prefix + '/visits/' + first.id + '/publish')).status, 204)
    assert.equal((await write(prefix + '/visits/' + first.id, visit, 'PATCH')).status, 409)
    const originals = await json('/account/visits', { cookie: owner })
    assert.equal(originals[0].recommendations, draftEdit.recommendations)
    assert.ok(originals[0].publishedAt)
    assert.doesNotMatch(JSON.stringify(originals), /privateNote|adminId|patientProfileId|Synthetic private/)
    assert.deepEqual(await json('/account/visits', { cookie: other }), [])
    assert.equal((await request('/account/visits/' + first.id, { cookie: other })).status, 404)
    const correction = await json(prefix + '/visits/' + first.id + '/correction', { method: 'POST', cookie: admin }, 201)
    assert.equal((await write(prefix + '/visits/' + correction.id, { ...visit, recommendations: 'A fictional correction.' }, 'PATCH')).status, 200)
    assert.equal((await json('/account/visits', { cookie: owner })).length, 1)
    assert.equal((await write(prefix + '/visits/' + correction.id + '/publish')).status, 204)
    const history = await json('/account/visits', { cookie: owner })
    assert.equal(history.length, 2)
    assert.equal(history.find(({ id }) => id === first.id).recommendations, draftEdit.recommendations)
    assert.equal(history.find(({ id }) => id === correction.id).supersedesId, first.id)

    const a = { product: 'Fictional A', amount: 'Test amount', instructions: 'Fictional application text', frequency: 'Daily' }
    const b = { ...a, product: 'Fictional B' }
    const plan = {
      title: 'Fictional First Plan', visitRecordId: first.id, instructions: 'Fictional general instructions',
      precautions: 'Fictional precautions', morning: [a, b], evening: [b],
    }
    assert.equal((await write(foreign + '/care-plans', plan)).status, 400)
    const saved = await json(prefix + '/care-plans', { method: 'POST', data: plan, cookie: admin }, 201)
    assert.deepEqual(await json('/account/care-plans', { cookie: owner }), [])
    assert.equal((await write(prefix + '/care-plans/' + saved.id, { ...plan, morning: [b, a] }, 'PATCH')).status, 200)
    assert.equal((await write(prefix + '/care-plans/' + saved.id + '/publish')).status, 204)
    const current = await json('/account/care-plans', { cookie: owner })
    assert.deepEqual(current[0].steps.filter(({ routine }) => routine === 'MORNING').map(({ product }) => product), [b.product, a.product])
    assert.equal((await write(prefix + '/care-plans/' + saved.id, plan, 'PATCH')).status, 409)

    const second = await json(prefix + '/care-plans', { method: 'POST', data: { ...plan, title: 'Fictional Second Plan' }, cookie: admin }, 201)
    const third = await json(prefix + '/care-plans', { method: 'POST', data: { ...plan, title: 'Fictional Third Plan' }, cookie: admin }, 201)
    const results = await Promise.all([second, third].map(({ id }) => write(prefix + '/care-plans/' + id + '/publish')))
    assert.ok(results.every(({ status }) => status === 204))
    const published = await json('/account/care-plans', { cookie: owner })
    assert.equal(published.filter(({ status }) => status === 'ACTIVE').length, 1)
    assert.equal(published.filter(({ status }) => status === 'ARCHIVED').length, 2)
    assert.equal(published.find(({ id }) => id === saved.id).status, 'ARCHIVED')
    assert.doesNotMatch(JSON.stringify(published), /visitRecordId|patientProfileId|adminId/)
    assert.deepEqual(await json('/account/care-plans', { cookie: other }), [])
    const audit = await prisma.adminStatusChange.findMany({ where: { adminId } })
    assert.ok(audit.some(({ nextStatus }) => nextStatus === 'PUBLISHED'))
    assert.equal(audit.filter(({ nextStatus }) => nextStatus === 'ARCHIVED').length, 2)
    assert.doesNotMatch(JSON.stringify(audit), /Fictional|Synthetic private/)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    try {
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      const profileFilter = { patientProfileId: { in: profiles } }
      await prisma.carePlanStep.deleteMany({ where: { carePlan: profileFilter } })
      await prisma.carePlan.deleteMany({ where: profileFilter })
      await prisma.privateClinicalNote.deleteMany({ where: { visit: profileFilter } })
      await prisma.visitRecord.deleteMany({ where: profileFilter })
      if (appointmentId) await prisma.appointment.delete({ where: { id: appointmentId } })
      await prisma.patientProfile.deleteMany({ where: { id: { in: profiles } } })
      await prisma.user.deleteMany({ where: { email: { in: emails } } })
    } finally {
      await prisma.$disconnect()
    }
  }
})
