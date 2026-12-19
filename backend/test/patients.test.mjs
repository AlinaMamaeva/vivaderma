import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('patient profiles, secure booking ownership, admin access, and audit history', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Set AUTH_TEST_DATABASE_URL to a disposable, migrated test database.')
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
  const email = `patient-${tag}@example.test`
  const otherEmail = `other-${tag}@example.test`
  const bookingEmail = `booking-${tag}@example.test`
  const adminEmail = `admin-${tag}@example.test`
  let adminId
  let clinicId

  function request(path, { method = 'GET', data, cookie, requestOrigin = origin } = {}) {
    return fixtureFetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        Origin: requestOrigin,
      },
      body: data ? JSON.stringify(data) : undefined,
    })
  }

  async function json(path, options = {}, status = 200) {
    const response = await request(path, options)
    assert.equal(response.status, status)
    return response.json()
  }

  async function auth(path, data, status) {
    const response = await request('/auth/' + path, { method: 'POST', data })
    assert.equal(response.status, status)
    return { cookie: response.headers.get('set-cookie').split(';')[0], user: (await response.json()).user }
  }

  try {
    const password = randomBytes(20).toString('hex')
    ;({ id: adminId } = await prisma.user.create({
      data: { fullName: 'Fictional Administrator', email: adminEmail, passwordHash: await hashPassword(password), role: 'ADMIN' },
      select: { id: true },
    }))
    const { cookie: admin } = await auth('login', { email: adminEmail, password }, 200)
    const clinic = await json('/admin/patients', {
      method: 'POST', cookie: admin, data: { fullName: 'Fictional Clinic Profile', email, phone: '2125550101' },
    }, 201)
    clinicId = clinic.id
    assert.equal(clinic.hasAccount, false)

    const { cookie: owner, user } = await auth('register', { fullName: 'Fictional Patient', email, password }, 201)
    const { cookie: other } = await auth('register', { fullName: 'Fictional Other Patient', email: otherEmail, password }, 201)
    const mine = await json('/account/profile', { cookie: owner })
    const theirs = await json('/account/profile', { cookie: other })
    assert.equal(mine.hasAccount, true)
    assert.equal(mine.fullName, user.fullName)
    assert.notEqual(mine.id, clinic.id)
    assert.notEqual(mine.id, theirs.id)
    assert.equal((await prisma.patientProfile.findUniqueOrThrow({ where: { id: clinic.id } })).userId, null)
    const linked = await prisma.patientProfile.findUniqueOrThrow({ where: { userId: user.id } })
    assert.equal(linked.fullName, null)
    assert.equal(linked.email, null)

    assert.equal((await request('/account/profile')).status, 401)
    assert.equal((await request('/account/profile', { cookie: admin })).status, 403)
    assert.equal((await request('/admin/patients/' + mine.id, { cookie: other })).status, 403)
    assert.equal((await request('/admin/patients/' + mine.id + '/appointments', { cookie: other })).status, 403)
    assert.equal((await request('/account/profile/' + mine.id, { cookie: other })).status, 404)
    assert.equal((await request('/account/appointments?patientProfileId=' + mine.id, { cookie: other })).status, 400)

    const personal = { fullName: 'Fictional Updated Patient', phone: '+1 (212) 555-0102' }
    assert.equal((await request('/account/profile', { method: 'PATCH', cookie: owner, data: { ...personal, email: otherEmail } })).status, 400)
    assert.equal((await request('/account/profile', { method: 'PATCH', cookie: other, data: { ...personal, userId: user.id } })).status, 400)
    assert.equal((await request('/account/profile', { method: 'PATCH', cookie: owner, data: { ...personal, phone: 'abc' } })).status, 400)
    const updated = await json('/account/profile', { method: 'PATCH', cookie: owner, data: personal })
    assert.equal(updated.fullName, personal.fullName)
    assert.equal(updated.phone, personal.phone)
    assert.equal(updated.email, email)
    assert.equal((await json('/auth/me', { cookie: owner })).user.fullName, personal.fullName)
    assert.equal((await json('/account/profile', { cookie: other })).fullName, theirs.fullName)

    const matches = await json('/admin/patients?limit=1&search=' + encodeURIComponent(email), { cookie: admin })
    assert.equal(matches.total, 2)
    assert.equal(matches.items.length, 1)
    const registered = await json('/admin/patients?account=registered&search=' + encodeURIComponent(email), { cookie: admin })
    const unregistered = await json('/admin/patients?account=without-account&search=' + encodeURIComponent(email), { cookie: admin })
    assert.deepEqual(registered.items.map(({ id }) => id), [mine.id])
    assert.deepEqual(unregistered.items.map(({ id }) => id), [clinic.id])
    assert.deepEqual(unregistered.stats, matches.stats)
    assert.equal(matches.stats.total, matches.stats.registered + matches.stats.withoutAccount)
    assert.equal((await request('/admin/patients?account=unknown', { cookie: admin })).status, 400)
    assert.equal((await request('/admin/patients/' + mine.id + '/overview', { cookie: other })).status, 403)

    const secondPage = await json('/admin/patients?limit=1&page=2&search=' + encodeURIComponent(email), { cookie: admin })
    assert.notEqual(secondPage.items[0].id, matches.items[0].id)
    assert.equal((await request('/admin/patients/' + mine.id, { method: 'PATCH', cookie: admin, data: { ...personal, email: otherEmail } })).status, 400)
    const clinicEdited = { fullName: 'Fictional Clinic Edited', email, phone: '2125550103' }
    assert.equal((await json('/admin/patients/' + clinic.id, { method: 'PATCH', cookie: admin, data: clinicEdited })).fullName, clinicEdited.fullName)
    const adminEdited = { fullName: 'Fictional Admin Edited', phone: personal.phone }
    await json('/admin/patients/' + mine.id, { method: 'PATCH', cookie: admin, data: adminEdited })
    assert.equal((await json('/account/profile', { cookie: owner })).fullName, adminEdited.fullName)

    const { days, timeZone } = await json('/appointments/availability?treatmentId=customized')
    const day = days.find(({ slots }) => slots.filter(({ available }) => available).length >= 4)
    assert.ok(day)
    const [first, , next] = day.slots.filter(({ available }) => available)
    const details = { treatmentId: 'customized', date: day.date, clientName: 'Fictional Guest', phone: '2125550104' }
    const guest = await json('/appointments', { method: 'POST', data: { ...details, startsAt: first.startsAt, email } }, 201)
    assert.equal((await request('/appointments', {
      method: 'POST', cookie: other, data: { ...details, startsAt: next.startsAt, email: bookingEmail, patientProfileId: mine.id },
    })).status, 400)
    assert.equal((await request('/appointments', {
      method: 'POST', cookie: owner, requestOrigin: 'https://untrusted.example.test',
      data: { ...details, startsAt: next.startsAt, email: bookingEmail },
    })).status, 403)
    const booked = await json('/appointments', {
      method: 'POST', cookie: owner, data: { ...details, startsAt: next.startsAt, email: bookingEmail },
    }, 201)
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: guest.id } })).patientProfileId, null)
    const savedBooking = await prisma.appointment.findUniqueOrThrow({ where: { id: booked.id } })
    assert.equal(savedBooking.patientProfileId, mine.id)
    assert.equal(booked.treatmentName, savedBooking.treatmentName)
    assert.equal(booked.startsAt, savedBooking.startsAt.toISOString())
    assert.equal(booked.status, savedBooking.status)
    assert.equal(booked.timeZone, timeZone)
    assert.equal(guest.startsAt, first.startsAt)
    const pastDate = new Date('2000-01-01T00:00:00Z')
    const completed = await prisma.appointment.create({ data: {
      treatmentId: 'customized', treatmentName: 'Fictional completed treatment', treatmentDuration: 60,
      clientName: 'Fictional patient', phone: '2125550104', email: bookingEmail, patientProfileId: mine.id,
      startsAt: new Date('2000-01-01T15:00:00Z'), endsAt: new Date('2000-01-01T16:00:00Z'),
      appointmentDate: pastDate, status: 'COMPLETED',
    } })
    await prisma.carePlan.create({ data: {
      patientProfileId: mine.id, adminId, title: 'Fictional active plan', instructions: 'Never returned by overview',
      precautions: '', status: 'ACTIVE', publishedAt: new Date(),
    } })
    const overview = await json('/admin/patients/' + mine.id + '/overview', { cookie: admin })
    assert.equal(overview.timeZone, timeZone)
    assert.deepEqual(overview.appointments.map(({ id }) => id), [booked.id])
    assert.deepEqual(Object.keys(overview.activePlan).sort(), ['publishedAt', 'title'])
    assert.equal(overview.activePlan.title, 'Fictional active plan')
    const directory = await json('/admin/patients?account=registered&search=' + mine.id, { cookie: admin })
    assert.equal(directory.items[0].lastCompletedVisit, completed.startsAt.toISOString())

    assert.deepEqual((await json('/account/appointments?period=upcoming', { cookie: owner })).items.map(({ id }) => id), [booked.id])
    assert.equal((await json('/account/appointments?period=upcoming', { cookie: other })).total, 0)
    assert.equal((await json('/admin/patients/' + clinic.id + '/appointments', { cookie: admin })).total, 0)
    assert.deepEqual((await json('/admin/patients/' + mine.id + '/appointments', { cookie: admin })).items.map(({ id }) => id), [booked.id, completed.id])
    assert.equal((await request('/admin/appointments/' + booked.id + '/status', { method: 'PATCH', cookie: admin, data: { status: 'CANCELLED' } })).status, 204)
    assert.equal((await json('/account/appointments?period=upcoming', { cookie: owner })).total, 0)
    assert.deepEqual((await json('/account/appointments?period=past', { cookie: owner })).items.map(({ id }) => id), [booked.id, completed.id])

    const audit = await prisma.adminStatusChange.findMany({ where: { adminId, resource: 'PATIENT_PROFILE' } })
    assert.equal(audit.length, 3)
    assert.ok(audit.every(({ changedFields }) => changedFields.includes('fullName') && !changedFields.includes(email)))
  } finally {
    await new Promise(resolve => server.close(resolve))
    try {
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.appointment.deleteMany({ where: { email: { in: [email, bookingEmail] } } })
      await prisma.carePlan.deleteMany({ where: { adminId } })
      await prisma.patientProfile.deleteMany({ where: { OR: [{ user: { email: { in: [email, otherEmail] } } }, ...(clinicId ? [{ id: clinicId }] : [])] } })
      await prisma.user.deleteMany({ where: { email: { in: [email, otherEmail, adminEmail] } } })
    } finally {
      await prisma.$disconnect()
    }
  }
})
