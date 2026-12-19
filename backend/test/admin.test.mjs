import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('admin access and audited appointment, message, and callback changes', async () => {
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
  const adminEmail = `admin-${tag}@example.test`
  const patientEmail = `patient-${tag}@example.test`
  const guestEmail = `guest-${tag}@example.test`
  let adminId
  let patientCookie
  let adminCookie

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

  async function read(path, cookie = adminCookie) {
    const response = await request(path, { cookie })
    assert.equal(response.status, 200)
    return response.json()
  }

  async function create(path, data) {
    const response = await request(path, { method: 'POST', data })
    assert.equal(response.status, 201)
    return response.json()
  }

  function change(path, data, cookie = adminCookie, requestOrigin = origin) {
    return request(path, { method: 'PATCH', data, cookie, requestOrigin })
  }

  try {
    const password = randomBytes(20).toString('hex')
    ;({ id: adminId } = await prisma.user.create({
      data: { fullName: 'Synthetic Admin', email: adminEmail, passwordHash: await hashPassword(password), role: 'ADMIN' },
      select: { id: true },
    }))
    const adminLogin = await request('/auth/login', { method: 'POST', data: { email: adminEmail, password } })
    assert.equal(adminLogin.status, 200)
    adminCookie = adminLogin.headers.get('set-cookie').split(';')[0]
    const patient = await request('/auth/register', { method: 'POST', data: { fullName: 'Synthetic Patient', email: patientEmail, password } })
    assert.equal(patient.status, 201)
    patientCookie = patient.headers.get('set-cookie').split(';')[0]

    for (const route of ['/dashboard', '/appointments', '/messages', '/callbacks', '/messages/' + tag]) {
      assert.equal((await request('/admin' + route)).status, 401)
      assert.equal((await request('/admin' + route, { cookie: patientCookie })).status, 403)
    }
    for (const route of ['/appointments/' + tag + '/status', '/messages/' + tag + '/read', '/callbacks/' + tag + '/status']) {
      assert.equal((await change('/admin' + route, {}, patientCookie)).status, 403)
    }

    const initial = await read('/admin/dashboard')
    assert.equal(new Date(initial.asOf).toISOString(), initial.asOf)
    assert.ok(initial.timeZone)
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: initial.timeZone }))
    const { days } = await read('/appointments/availability?treatmentId=customized')
    const day = days.find(({ slots }) => slots.filter(({ available }) => available).length >= 4)
    assert.ok(day)
    const [first, , adjacent] = day.slots.filter(({ available }) => available)
    const guest = { treatmentId: 'customized', date: day.date, clientName: 'Synthetic Guest ' + tag, email: guestEmail, phone: '2125550101' }
    const appointment = await create('/appointments', { ...guest, startsAt: first.startsAt })
    const second = await create('/appointments', { ...guest, startsAt: adjacent.startsAt })
    const message = await create('/contact', { fullName: 'Synthetic Message', email: guestEmail, subject: 'General Inquiry', message: 'Fictional message for an integration test.' })
    const callback = await create('/callbacks', { name: 'Synthetic Callback', email: guestEmail, phone: '2125550102' })
    const overview = await read('/admin/dashboard')
    assert.equal(overview.stats.pendingAppointments, initial.stats.pendingAppointments + 2)
    assert.equal(overview.stats.unreadMessages, initial.stats.unreadMessages + 1)
    assert.equal(overview.stats.pendingCallbacks, initial.stats.pendingCallbacks + 1)
    assert.ok(overview.messages.some(item => item.fullName === 'Synthetic Message' && item.subject === 'General Inquiry'))
    assert.equal(overview.stats.todayAppointments, overview.schedule.length)
    assert.ok(overview.messages.length <= 5)
    assert.doesNotMatch(JSON.stringify(overview), /"(id|email|phone|content|message|patientProfileId|adminId)":/)
    assert.equal(overview.stats.unreadPatientMessages, 0)
    assert.equal(overview.stats.ordersToFulfill, await prisma.order.count({
      where: { paymentStatus: 'PAID', status: { in: ['CONFIRMED', 'PROCESSING', 'READY_FOR_PICKUP', 'SHIPPED'] } },
    }))

    const list = await read('/admin/appointments?status=PENDING&limit=1&search=' + tag)
    assert.equal(list.items.length, 1)
    assert.equal(list.total, 2)
    assert.equal(list.stats.pending, overview.stats.pendingAppointments)
    const inRange = await read(`/admin/appointments?search=${tag}&from=${day.date}&to=${day.date}`)
    assert.equal(inRange.total, 2)
    const outside = await read(`/admin/appointments?search=${tag}&to=2000-01-01`)
    assert.equal(outside.total, 0)
    assert.deepEqual(outside.stats, list.stats)
    assert.equal((await request('/admin/appointments?from=2026-02-30', { cookie: adminCookie })).status, 400)
    assert.equal((await request('/admin/appointments?from=2026-03-01&to=2026-02-01', { cookie: adminCookie })).status, 400)
    const detailPath = '/admin/appointments/' + appointment.id
    const detail = await read(detailPath)
    assert.equal(detail.appointment.email, guestEmail)
    assert.equal(detail.appointment.startsAt, first.startsAt)
    assert.ok(detail.appointment.treatmentDuration > 0)
    assert.equal((await request(detailPath, { cookie: patientCookie })).status, 403)

    assert.notEqual((await read('/admin/appointments?status=PENDING&limit=1&page=2&search=' + tag)).items[0].id, list.items[0].id)
    assert.equal((await request('/admin/appointments?status=WRONG', { cookie: adminCookie })).status, 400)
    assert.equal((await change(`/admin/appointments/${appointment.id}/status`, { status: 'COMPLETED' })).status, 409)
    assert.equal((await change(`/admin/appointments/${appointment.id}/status`, { status: 'CONFIRMED' }, adminCookie, 'https://untrusted.example.test')).status, 403)
    assert.equal((await change(`/admin/appointments/${appointment.id}/status`, { status: 'CONFIRMED' })).status, 204)
    assert.equal((await change(`/admin/appointments/${appointment.id}/status`, { status: 'CANCELLED' })).status, 204)
    const refreshed = await read('/appointments/availability?treatmentId=customized')
    assert.ok(refreshed.days.find(({ date }) => date === day.date).slots.find(({ startsAt }) => startsAt === first.startsAt).available)
    assert.equal((await change(`/admin/appointments/${second.id}/status`, { status: 'CONFIRMED' })).status, 204)
    assert.equal((await change(`/admin/appointments/${second.id}/status`, { status: 'COMPLETED' })).status, 204)
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: second.id } })).status, 'COMPLETED')
    const after = (await read('/admin/appointments?status=CANCELLED&limit=1')).stats
    assert.equal(after.total, list.stats.total)
    assert.equal(after.pending, list.stats.pending - 2)
    assert.equal(after.cancelled, list.stats.cancelled + 1)
    assert.equal((await read(detailPath)).appointment.status, 'CANCELLED')


    const unread = await read('/admin/messages?status=UNREAD')
    assert.ok(unread.items.some(({ id }) => id === message.id))
    const inbox = '/admin/messages?limit=5&search=' + encodeURIComponent(guestEmail.toUpperCase())
    const found = await read(inbox)
    assert.deepEqual(found.tabs, { all: 1, unread: 1, read: 0 })
    assert.equal(found.stats.all, found.stats.unread + found.stats.read)
    assert.equal(found.items[0].preview, 'Fictional message for an integration test.')
    assert.equal((await read(inbox + '&status=READ')).total, 0)
    assert.equal((await read('/admin/messages?search=%25')).total, 0)
    for (const term of ['synthetic message', 'general inquiry']) {
      assert.ok((await read('/admin/messages?search=' + encodeURIComponent(term))).items.some(item => item.id === message.id))
    }
    assert.ok(unread.items.every((item) => !('message' in item)))
    assert.equal((await read('/admin/messages/' + message.id)).message, 'Fictional message for an integration test.')
    assert.equal((await change(`/admin/messages/${message.id}/read`, { isRead: true })).status, 204)
    assert.equal((await read('/admin/messages/' + message.id)).isRead, true)
    const changed = await read(inbox + '&status=UNREAD')
    assert.equal(changed.total, 0)
    assert.equal(changed.stats.unread, found.stats.unread - 1)
    assert.deepEqual(changed.tabs, { all: 1, unread: 0, read: 1 })
    assert.equal((await change(`/admin/messages/${message.id}/read`, { isRead: false })).status, 204)
    assert.equal((await read('/admin/messages/' + message.id)).isRead, false)

    const byEmail = '/admin/callbacks?limit=5&search=' + encodeURIComponent(guestEmail.toUpperCase())
    const callbacks = await read(byEmail)
    assert.deepEqual(callbacks.tabs, { all: 1, PENDING: 1, IN_PROGRESS: 0, COMPLETED: 0 })
    assert.equal(callbacks.stats.all, callbacks.stats.PENDING + callbacks.stats.IN_PROGRESS + callbacks.stats.COMPLETED)
    assert.equal(callbacks.items[0].id, callback.id)
    assert.ok(!('notifications' in callbacks.items[0]))
    for (const term of ['synthetic callback', '(212) 555-0102']) {
      assert.ok((await read('/admin/callbacks?search=' + encodeURIComponent(term))).items.some(item => item.id === callback.id))
    }
    assert.equal((await read(byEmail + '&status=COMPLETED')).total, 0)
    const notifications = await prisma.callbackNotification.findMany({ where: { requestId: callback.id }, orderBy: { channel: 'asc' } })
    assert.equal(notifications.length, 2)
    assert.equal((await change(`/admin/callbacks/${callback.id}/status`, { status: 'IN_PROGRESS' })).status, 204)
    assert.ok((await read('/admin/callbacks?status=IN_PROGRESS')).items.some(({ id }) => id === callback.id))
    assert.equal((await change(`/admin/callbacks/${callback.id}/status`, { status: 'COMPLETED' })).status, 204)
    assert.equal((await read('/admin/dashboard')).stats.pendingCallbacks, initial.stats.pendingCallbacks)
    const completed = await read(byEmail + '&status=COMPLETED')
    assert.equal(completed.total, 1)
    assert.equal(completed.stats.PENDING, callbacks.stats.PENDING - 1)
    assert.equal(completed.tabs.COMPLETED, 1)
    assert.deepEqual(await prisma.callbackNotification.findMany({ where: { requestId: callback.id }, orderBy: { channel: 'asc' } }), notifications)

    const audit = await prisma.adminStatusChange.findMany({ where: { adminId } })
    assert.equal(audit.length, 8)
    assert.ok(audit.every(({ createdAt }) => Number.isFinite(createdAt.getTime())))
    assert.ok(audit.some(({ recordId, previousStatus, nextStatus }) => recordId === appointment.id && previousStatus === 'CONFIRMED' && nextStatus === 'CANCELLED'))
  } finally {
    await new Promise(resolve => server.close(resolve))
    try {
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.appointment.deleteMany({ where: { email: guestEmail } })
      await prisma.contactMessage.deleteMany({ where: { email: guestEmail } })
      await prisma.callbackNotification.deleteMany({ where: { request: { email: guestEmail } } })
      await prisma.customerRequest.deleteMany({ where: { email: guestEmail } })
      await prisma.patientProfile.deleteMany({ where: { user: { email: patientEmail } } })
      await prisma.user.deleteMany({ where: { email: { in: [adminEmail, patientEmail] } } })
    } finally {
      await prisma.$disconnect()
    }
  }
})
