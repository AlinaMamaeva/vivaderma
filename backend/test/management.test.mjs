import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'

test('catalog, clinic schedule, appointments and public images', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const folder = await mkdtemp(join(tmpdir(), 'vivaderma-test-images-'))
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL,
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'true',
    CORS_ORIGINS: origin,
    TREATMENT_IMAGE_DIR: folder,
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { initialSchedule, scheduledSlots, clinicDateKey } = await import('../dist/services/booking-schedule.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`
  let admin
  let patient
  let treatmentId
  let categoryId
  let adminId
  let initial
  const tag = randomUUID()

  const request = (path, { method = 'GET', body, cookie, requestOrigin = origin } = {}) => {
    const multipart = body instanceof FormData
    return fixtureFetch(base + path, {
      method, body: body ? multipart ? body : JSON.stringify(body) : undefined,
      headers: { Origin: requestOrigin, ...(cookie ? { Cookie: cookie } : {}), ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}) },
    })
  }
  async function expect(path, status, options) {
    const response = await request(path, options)
    assert.equal(response.status, status, `${options?.method ?? 'GET'} ${path}: ${response.status === status ? '' : await response.text()}`)
    return response
  }
  const json = async (path, status, options) => (await expect(path, status, options)).json()
  const edit = (method, body) => ({ method, body, cookie: admin })
  const auth = (response) => response.headers.get('set-cookie').split(';')[0]
  const schedulePath = '/admin/settings/schedule'
  const treatmentsPath = '/admin/treatments'
  const categoryPath = '/admin/treatment-categories'
  const email = `management-${tag}@example.test`
  const patientEmail = `management-patient-${tag}@example.test`
  const guestEmail = `management-guest-${tag}@example.test`
  const password = randomBytes(20).toString('hex')

  try {
    const { id } = await prisma.user.create({ data: { email, fullName: 'Synthetic Admin', passwordHash: await hashPassword(password), role: 'ADMIN' } })
    adminId = id
    admin = auth(await expect('/auth/login', 200, { method: 'POST', body: { email, password } }))
    patient = auth(await expect('/auth/register', 201, { method: 'POST', body: { email: patientEmail, password, fullName: 'Synthetic Patient' } }))
    for (const route of [treatmentsPath, categoryPath, schedulePath]) {
      await expect(route, 401)
      await expect(route, 403, { cookie: patient })
      await expect(route, 403, { method: route === schedulePath ? 'PUT' : 'POST', cookie: patient, body: {} })
    }
    await expect(treatmentsPath, 403, { ...edit('POST', {}), requestOrigin: 'https://different.example.test' })
    await expect(treatmentsPath + '?status=hidden', 400, { cookie: admin })

    const seeded = await json(schedulePath, 200, { cookie: admin })
    const { timeZone, ...initialDraft } = seeded
    initial = initialDraft
    assert.equal(timeZone, initialSchedule.timeZone)
    assert.deepEqual(initial.weekly, initialSchedule.weekly)
    assert.equal(initial.slotMinutes, initialSchedule.slotMinutes)
    const readCatalog = (program = 'all') => json('/treatments?program=' + program, 200)
    assert.ok((await readCatalog('acne')).some(({ id, summary }) => id === 'virtual-acne' && summary.length > 0))

    const category = { name: 'Synthetic Treatments ' + tag, acneProgram: true }
    ;({ id: categoryId } = await json(categoryPath, 201, edit('POST', category)))
    await expect(categoryPath, 409, edit('POST', category))
    const draft = {
      name: 'Fictional Facial ' + tag, categoryId, summary: 'Short information', details: 'Details',
      preparation: 'Preparation', aftercare: 'Aftercare', priceCents: 12345, duration: 30, displayOrder: 0, isActive: false,
    }
    await expect(treatmentsPath, 400, edit('POST', { ...draft, priceCents: 19.5 }))
    await expect(treatmentsPath, 400, edit('POST', { ...draft, duration: 0 }))
    ;({ id: treatmentId } = await json(treatmentsPath, 201, edit('POST', draft)))
    const adminTreatment = treatmentsPath + '/' + treatmentId
    const adminImage = adminTreatment + '/image'
    const publicImage = '/treatments/' + treatmentId + '/image'
    assert.ok(!(await readCatalog()).some(({ id }) => id === treatmentId))
    const filtered = await json(treatmentsPath + '?status=inactive&search=Fictional&categoryId=' + categoryId, 200, { cookie: admin })
    assert.deepEqual(filtered.map(({ id }) => id), [treatmentId])

    const upload = (buffer, cookie = admin) => {
      const body = new FormData()
      body.set('photo', new Blob([buffer], { type: 'image/jpeg' }), '../synthetic.jpg')
      return { method: 'PUT', body, cookie }
    }
    const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#dcc9bb' } }).png().toBuffer()
    const tooWide = await sharp({ create: { width: 6001, height: 1, channels: 3, background: '#fff' } }).png().toBuffer()
    await expect(adminImage, 403, upload(image, patient))
    await expect(adminImage, 415, upload('not an image'))
    await expect(adminImage, 400, upload(image.subarray(0, 13)))
    await expect(adminImage, 400, upload(tooWide))
    await expect(adminImage, 413, upload(Buffer.alloc(8 * 1024 * 1024 + 1)))
    await expect(adminImage, 204, upload(image))
    await expect(publicImage, 404)
    await expect(adminTreatment + '/image', 401)
    await expect(adminTreatment, 200, edit('PUT', { ...draft, isActive: true }))
    const publicResponse = await expect(publicImage, 200)
    assert.match(publicResponse.headers.get('content-type'), /^image\/webp/)
    assert.equal((await sharp(Buffer.from(await publicResponse.arrayBuffer())).metadata()).width, 32)
    const catalogItem = (await readCatalog('acne')).find(({ id }) => id === treatmentId)
    assert.equal(catalogItem.priceCents, 12345)
    assert.equal(catalogItem.hasImage, true)
    assert.equal(catalogItem.preparation, 'Preparation')
    assert.equal(catalogItem.imageKey, undefined)
    const replacement = await sharp(image).resize(16, 12).jpeg().toBuffer()
    await expect(adminImage, 204, upload(replacement))
    assert.equal((await sharp(Buffer.from(await (await expect(publicImage, 200)).arrayBuffer())).metadata()).width, 16)
    await expect(categoryPath + '/' + categoryId, 200, edit('PUT', { ...category, acneProgram: false }))
    assert.ok(!(await readCatalog('acne')).some(({ id }) => id === treatmentId))

    const date = (days) => clinicDateKey(new Date(Date.now() + days * 86_400_000), timeZone)
    const target = date(3)
    const holiday = date(4)
    const blocked = date(5)
    const weekly = Array.from({ length: 7 }, () => [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '16:00' }])
    weekly[new Date(date(6) + 'T00:00:00Z').getUTCDay()] = []
    const schedule = { weekly, slotMinutes: 30, minAdvanceMinutes: 1440, maxBookingDays: 10, exceptions: [
      { label: 'Holiday', from: holiday, to: holiday, interval: null },
      { label: 'Blocked time', from: blocked, to: blocked, interval: { start: '09:30', end: '10:30' } },
    ] }
    await expect(schedulePath, 400, edit('PUT', { ...schedule, weekly: Array.from({ length: 7 }, () => [
      { start: '09:00', end: '12:00' }, { start: '11:00', end: '13:00' },
    ]) }))
    await expect(schedulePath, 200, edit('PUT', schedule))
    const availability = () => json('/appointments/availability?treatmentId=' + treatmentId, 200)
    const days = (await availability()).days
    const byDate = (key) => days.find(({ date: day }) => day === key).slots
    assert.equal(days.length, 10)
    assert.equal(byDate(holiday).length, 0)
    assert.equal(byDate(date(6)).length, 0)
    assert.ok(byDate(date(0)).every(({ available }) => !available))
    assert.equal(byDate(target).length, 12)
    assert.equal(byDate(blocked).length, 10)

    const first = byDate(target)[0].startsAt
    const guest = { treatmentId, date: target, startsAt: first, clientName: 'Synthetic Guest', email: guestEmail, phone: '2125550101' }
    const lunch = new Date(Date.parse(first) + 3 * 3600000).toISOString()
    await expect('/appointments', 409, { method: 'POST', body: { ...guest, startsAt: lunch } })
    await expect('/appointments', 409, { method: 'POST', body: { ...guest, date: date(11) } })
    await expect('/appointments', 409, { method: 'POST', body: { ...guest, date: holiday } })

    const pair = await Promise.all([1, 2].map(() => request('/appointments', { method: 'POST', body: guest })))
    assert.deepEqual(pair.map(({ status }) => status).sort(), [201, 409])
    const booking = await pair.find(({ status }) => status === 201).json()
    assert.equal((await availability()).days.find(({ date }) => date === target).slots[0].available, false)
    assert.ok(!JSON.stringify(await availability()).includes(guestEmail))

    await expect(adminTreatment, 200, edit('PUT', { ...draft, name: 'Edited Service', priceCents: 15000, duration: 60, isActive: true }))
    const historical = await prisma.appointment.findUniqueOrThrow({ where: { id: booking.id } })
    assert.equal(historical.treatmentName, draft.name)
    assert.equal(historical.treatmentPriceCents, 12345)
    assert.equal(historical.treatmentDuration, 30)
    assert.equal(historical.endsAt - historical.startsAt, 30 * 60_000)
    assert.equal((await availability()).days.find(({ date }) => date === target).slots.length, 10)

    const conflicting = { ...schedule, exceptions: [...schedule.exceptions, { label: 'Vacation', from: target, to: target, interval: null }] }
    for (const [path, method] of [[schedulePath + '/preview', 'POST'], [schedulePath, 'PUT']]) {
      const { conflicts } = await json(path, 200, edit(method, conflicting))
      assert.ok(conflicts.some(({ id }) => id === booking.id))
      assert.ok(!JSON.stringify(conflicts).includes(guestEmail))
    }
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: booking.id } })).status, 'PENDING')
    assert.equal((await availability()).days.find(({ date }) => date === target).slots.length, 0)
    await expect(adminTreatment, 200, edit('PUT', draft))
    await expect('/appointments/availability?treatmentId=' + treatmentId, 404)
    await expect('/appointments', 404, { method: 'POST', body: guest })
    await expect(publicImage, 404)
    await expect(adminTreatment, 200, edit('PUT', { ...draft, isActive: true }))
    assert.ok((await readCatalog()).some(({ id }) => id === treatmentId))

    const audit = await prisma.adminStatusChange.findMany({ where: { adminId } })
    assert.ok(audit.some((row) => row.resource === 'TREATMENT' && row.changedFields.includes('image')))
    assert.ok(audit.some((row) => row.resource === 'CLINIC_SCHEDULE'))
    assert.ok(audit.some((row) => row.resource === 'TREATMENT_CATEGORY'))

    const dst = { ...seeded, timeZone: 'America/New_York', slotMinutes: 30, exceptions: [],
      weekly: Array.from({ length: 7 }, () => [{ start: '01:00', end: '04:00' }]) }
    const times = (day, settings = dst) => scheduledSlots(day, 30, settings).map(({ startsAt }) => startsAt.toISOString().slice(11, 16))
    assert.deepEqual(times('2027-03-14'), ['06:00', '06:30', '07:00', '07:30'])
    assert.deepEqual(times('2027-11-07'), ['05:00', '05:30', '06:00', '06:30', '07:00', '07:30', '08:00', '08:30'])
    const block = { from: '2027-11-07', to: '2027-11-07', label: '', interval: { start: '01:30', end: '02:00' } }
    assert.deepEqual(times('2027-11-07', { ...dst, exceptions: [block] }), ['05:00', '06:00', '07:00', '07:30', '08:00', '08:30'])
  } finally {
    try {
      if (initial && admin) await request(schedulePath, edit('PUT', initial))
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.appointment.deleteMany({ where: { email: guestEmail } })
      if (treatmentId) await prisma.treatment.delete({ where: { id: treatmentId } })
      if (categoryId) await prisma.treatmentCategory.delete({ where: { id: categoryId } })
      await prisma.patientProfile.deleteMany({ where: { user: { email: patientEmail } } })
      await prisma.user.deleteMany({ where: { email: { in: [email, patientEmail] } } })
    } finally {
      await new Promise((resolve) => server.close(resolve))
      await prisma.$disconnect()
      await rm(folder, { recursive: true, force: true })
    }
  }
})
