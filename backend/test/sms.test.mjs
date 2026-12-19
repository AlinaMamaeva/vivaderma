import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import twilio from 'twilio'

test('SMS consent, scheduling, delivery isolation and signed callbacks', { timeout: 45000 }, async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const origin = 'https://portal.example.test'
  const webhookHost = 'https://sms.example.test'
  const token = randomBytes(24).toString('hex')
  const account = 'AC' + '1'.repeat(32)
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, CORS_ORIGINS: origin, NODE_ENV: 'test',
    AUTH_COOKIE_SECURE: 'true', AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    SMS_ENABLED: 'true', SMS_PROVIDER: 'mock', SMS_EXTERNAL_APPROVED: 'false',
    SMS_TWILIO_ACCOUNT_SID: account, SMS_TWILIO_AUTH_TOKEN: token, SMS_WEBHOOK_BASE_URL: webhookHost,
    SMS_WEBSITE_URL: origin, STRIPE_PAYMENTS_ENABLED: 'false', STRIPE_LIVE_PAYMENTS_ENABLED: 'false',
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { environment } = await import('../dist/config/environment.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { enqueueSms, processSmsQueue, nextSmsWindow } = await import('../dist/services/sms-queue.js')
  const { smsMode } = await import('../dist/services/sms-provider.js')
  const { transitionOrder } = await import('../dist/services/orders.js')
  const { ensureClinicSchedule } = await import('../dist/services/clinic-schedule.js')
  const originServer = app.listen(0, '127.0.0.1')
  await once(originServer, 'listening')
  const base = `http://127.0.0.1:${originServer.address().port}/api`
  const password = randomBytes(24).toString('hex')
  const phone = '+12125550174'
  const secondPhone = '+12125550175'
  const adminEmail = 'fictional-admin-' + randomUUID() + '@example.test'
  const patientEmail = 'fictional-patient-' + randomUUID() + '@example.test'
  const otherEmail = 'fictional-other-' + randomUUID() + '@example.test'

  async function request(path, expected, options = {}) {
    const { method = 'GET', actor, data, originHeader = origin, identity = actor?.id, signature } = options
    const encoded = data instanceof URLSearchParams
    const res = await fixtureFetch(base + path, { method, headers: {
      Origin: originHeader, ...(actor && { Cookie: actor.cookie }), ...(identity && { 'X-Private-Identity': identity }),
      ...(data && { 'Content-Type': encoded ? 'application/x-www-form-urlencoded' : 'application/json' }),
      ...(signature && { 'X-Twilio-Signature': signature }),
    }, body: data ? encoded ? data : JSON.stringify(data) : undefined })
    assert.equal(res.status, expected, `${path}: ${res.status === expected ? '' : await res.text()}`)
    return res
  }
  async function sign(email, admin = false) {
    const res = await request('/auth/' + (admin ? 'login' : 'register'), admin ? 200 : 201, {
      method: 'POST', data: { email, password, ...(!admin && { fullName: 'Fictional SMS Patient' }) },
    })
    const cookie = res.headers.getSetCookie()[0].split(';')[0]
    const { user } = await (await request('/auth/me', 200, { actor: { cookie } })).json()
    return { cookie, id: user.id }
  }
  function webhook(path, data, expected = 204, valid = true) {
    const params = { AccountSid: account, ...data }
    const signature = valid ? twilio.getExpectedTwilioSignature(token, webhookHost + '/api' + path, params) : 'invalid'
    return request(path, expected, { method: 'POST', data: new URLSearchParams(params), signature })
  }

  try {
    await ensureClinicSchedule()
    await prisma.user.create({ data: { email: adminEmail, role: 'ADMIN', fullName: 'Fictional SMS Admin', passwordHash: await hashPassword(password) } })
    const admin = await sign(adminEmail, true)
    const patient = await sign(patientEmail)
    const other = await sign(otherEmail)
    await verifiedPatient(prisma, patientEmail)
    const prefs = '/account/sms'
    const management = '/admin/sms'
    const userAction = (data, method = 'PUT', actor = patient) => ({ method, actor, data })
    const select = { phone: '+1 (212) 555-0174', categories: ['APPOINTMENTS', 'ACCOUNT', 'ORDERS'], language: 'en', optIn: false }
    const post = (actor, data = {}) => ({ method: 'POST', actor, data })
    const settings = { reminders: true, reminderHours: 24, quietStart: 0, quietEnd: 0, shortTemplates: [],
      enabledEvents: ['APPOINTMENT_REQUESTED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_RESCHEDULED',
        'APPOINTMENT_REMINDER', 'PATIENT_MESSAGE', 'VISIT_PUBLISHED', 'SKINCARE_PLAN_PUBLISHED', 'ORDER_PAID', 'ACCOUNT_NOTICE'] }
    const profile = await prisma.patientProfile.findUniqueOrThrow({ where: { userId: patient.id } })
    await request(prefs, 401)
    await request(prefs, 403, { actor: admin })
    await request(management, 403, { actor: patient })
    await request(prefs, 409, { actor: other, identity: patient.id })
    await request(management + '/settings', 200, userAction(settings, 'PUT', admin))
    await request(prefs, 400, userAction({ ...select, phone: 'invalid' }))
    await request(prefs, 409, userAction({ ...select, optIn: true }))
    await request(prefs, 403, { ...userAction(select), originHeader: 'https://outside.example.test' })
    const saved = await (await request(prefs, 200, userAction(select))).json()
    assert.equal(saved.phone, phone)
    assert.equal(saved.verified, false)
    const verify = (code) => request(prefs + '/verification/check', code === '000000' ? 200 : 400, post(patient, { code }))
    const started = await request(prefs + '/verification', 204, post(patient))
    assert.equal(await started.text(), '')
    await request(prefs + '/verification', 429, post(patient))
    for (let i = 0; i < 5; i++) await verify('111111')
    await request(prefs + '/verification/check', 429, post(patient, { code: '000000' }))
    await prisma.smsPreference.update({ where: { userId: patient.id }, data: { challengeAt: new Date(Date.now() - 11 * 60_000) } })
    const expired = await request(prefs + '/verification/check', 409, post(patient, { code: '000000' }))
    assert.equal((await expired.json()).error.code, 'SMS_VERIFY_EXPIRED')
    await request(prefs + '/verification', 204, post(patient))
    assert.equal((await (await verify('000000')).json()).verified, true)
    assert.equal((await (await request(prefs, 200, userAction({ ...select, optIn: true }))).json()).optedIn, true)
    assert.equal(await prisma.smsConsentEvent.count({ where: { userId: patient.id, action: 'OPT_IN', source: 'PATIENT_PORTAL' } }), 1)
    assert.equal((await (await request(prefs, 200, { actor: other })).json()).phone, '')
    await request(prefs, 200, userAction({ ...select, phone: secondPhone }, 'PUT', other))
    await request(management + '/trigger', 409, post(admin, { patientId: (await prisma.patientProfile.findUniqueOrThrow({ where: { userId: other.id } })).id }))

    const calendar = await (await request('/appointments/availability?treatmentId=customized', 200)).json()
    const options = calendar.days.flatMap(({ date, slots }) => slots.filter(({ available }) => available).map(({ startsAt }) => ({ startsAt, date })))
      .filter(({ startsAt }) => Date.parse(startsAt) > Date.now() + 5 * 86400000)
    const available = options[0]
    const replacement = options.find(({ date }) => date !== available.date)
    const appointment = await (await request('/appointments', 201, post(patient, {
      ...available, treatmentId: 'customized', clientName: 'Fictional SMS Patient', email: patientEmail, phone,
    }))).json()
    const jobs = () => prisma.smsJob.findMany({ where: { userId: patient.id } })
    assert.ok((await jobs()).some(({ event }) => event === 'APPOINTMENT_REQUESTED'))
    const apptUrl = '/admin/appointments/' + appointment.id
    const appointmentStatus = (status) => userAction({ status }, 'PATCH', admin)
    await request(apptUrl + '/status', 204, appointmentStatus('CONFIRMED'))
    const confirmation = (await jobs()).find(({ event }) => event === 'APPOINTMENT_CONFIRMED')
    const firstReminder = (await jobs()).find(({ event }) => event === 'APPOINTMENT_REMINDER')
    assert.equal(+firstReminder.dueAt, Date.parse(available.startsAt) - 86400000)
    const sent = []
    const send = () => ({ async send(to, body, attemptId) {
      sent.push({ to, body, attemptId })
      return 'SM' + randomBytes(16).toString('hex')
    } })
    await Promise.all([processSmsQueue(5, send), processSmsQueue(5, send)])
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, phone)
    assert.match(sent[0].body, /Viva Derma: Your appointment was confirmed\. https:\/\/portal\.example\.test\/account/)
    assert.doesNotMatch(sent[0].body, /Fictional|customized|example\.test@|[a-f0-9]{8}-/)
    const attempt = await prisma.smsAttempt.findFirstOrThrow({ where: { jobId: confirmation.id } })
    assert.equal(attempt.status, 'SUBMITTED')
    const statusCallback = '/sms/twilio/status/' + attempt.id
    await webhook(statusCallback, { MessageSid: attempt.sid, MessageStatus: 'delivered' }, 403, false)
    await webhook(statusCallback, { MessageSid: attempt.sid, MessageStatus: 'delivered' })
    await webhook(statusCallback, { MessageSid: attempt.sid, MessageStatus: 'delivered' })
    await webhook(statusCallback, { MessageSid: attempt.sid, MessageStatus: 'queued' })
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { id: confirmation.id } })).status, 'DELIVERED')
    await request(apptUrl + '/schedule', 403, userAction(replacement, 'PATCH', patient))
    await request(apptUrl + '/schedule', 204, userAction(replacement, 'PATCH', admin))
    const activeReminder = (await jobs()).find(({ event, status }) => event === 'APPOINTMENT_REMINDER' && status === 'PENDING')
    assert.equal(+activeReminder.dueAt, Date.parse(replacement.startsAt) - 86400000)
    await request(apptUrl + '/status', 204, appointmentStatus('CANCELLED'))
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { id: activeReminder.id } })).status, 'CANCELLED')
    assert.equal(nextSmsWindow(new Date('2026-03-08T06:30:00Z'), 'America/New_York', 1, 3).toISOString(), '2026-03-08T07:00:00.000Z')
    assert.equal(nextSmsWindow(new Date('2026-11-01T05:30:00Z'), 'America/New_York', 1, 2).toISOString(), '2026-11-01T07:00:00.000Z')
    await processSmsQueue(10, send)

    const previewPath = management + '/preview/' + profile.id
    await request(previewPath, 403, { actor: patient })
    await request(previewPath, 409, { actor: admin, identity: patient.id })
    const preview = async () => (await (await request(previewPath, 200, { actor: admin })).json())
    const ineligiblePath = management + '/preview/' + (await prisma.patientProfile.findUniqueOrThrow({ where: { userId: other.id } })).id
    const ineligible = await (await request(ineligiblePath, 200, { actor: admin })).json()
    assert.equal(ineligible.verified, false)
    assert.equal(ineligible.consent, false)
    assert.equal(ineligible.eligible, false)
    const beforePreview = await prisma.smsJob.count()
    assert.deepEqual(await preview(), {
      linked: true, verified: true, consent: true, suppressed: false, enabled: true,
      provider: 'mock', alreadyQueued: false, eligible: true,
      message: 'Viva Derma: There is an update for you in your account. https://portal.example.test/account Reply STOP to opt out.',
    })
    assert.equal(await prisma.smsJob.count(), beforePreview)
    const manual = () => request(management + '/trigger', 204, post(admin, { patientId: profile.id }))
    await manual()
    assert.equal((await preview()).alreadyQueued, true)
    assert.equal((await preview()).eligible, false)
    await request(management + '/trigger', 409, post(admin, { patientId: profile.id }))
    const transient = () => ({ async send() { throw { status: 429 } } })
    const notice = (await jobs()).find(({ event }) => event === 'ACCOUNT_NOTICE')
    for (let retry = 0; retry < 3; retry++) {
      await prisma.smsJob.update({ where: { id: notice.id }, data: { dueAt: new Date(0) } })
      await processSmsQueue(10, transient)
    }
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { id: notice.id } })).status, 'FAILED')
    await request(management + '/' + notice.id + '/retry', 204, post(admin))
    const ambiguous = () => ({ async send() { throw new Error('Synthetic timeout') } })
    await processSmsQueue(10, ambiguous)
    await request(management + '/' + notice.id + '/retry', 409, post(admin))
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { id: notice.id } })).failure, 'AMBIGUOUS')
    assert.equal(await prisma.smsAttempt.count({ where: { jobId: notice.id } }), 4)

    const enqueueNotice = async (key) => prisma.$transaction((tx) => enqueueSms(tx, patient.id, 'ACCOUNT_NOTICE', patient.id, key))
    await enqueueNotice('synthetic-permanent')
    await processSmsQueue(10, () => ({ async send() { throw { status: 400 } } }))
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { eventKey: 'synthetic-permanent' } })).failure, 'REJECTED')
    await enqueueNotice('synthetic-restart')
    const crash = await prisma.smsJob.update({ where: { eventKey: 'synthetic-restart' },
      data: { status: 'PROCESSING', claimedAt: new Date(0), deliveries: { create: { number: 1, createdAt: new Date(0) } } },
      include: { deliveries: true },
    })
    await processSmsQueue(10, send)
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { id: crash.id } })).failure, 'AMBIGUOUS')
    await webhook('/sms/twilio/status/' + crash.deliveries[0].id, { MessageSid: 'SM' + '3'.repeat(32), MessageStatus: 'delivered' })
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { id: crash.id } })).status, 'DELIVERED')

    const verification = await (await request('/account/messages/verify-code', 201, post(patient))).json()
    const adminMessaging = '/admin/patient-messages'
    await request(adminMessaging + '/patients/' + profile.id + '/verify', 200, post(admin, { code: verification.code }))
    const conversation = await (await request(adminMessaging + '/patients/' + profile.id + '/conversation', 201, post(admin))).json()
    const privateMessage = 'Fictional private clinical content sentinel'
    const messages = adminMessaging + '/conversations/' + conversation.id + '/messages'
    const outbox = async () => prisma.smsJob.findMany({ where: { event: 'PATIENT_MESSAGE', resourceId: conversation.id }, orderBy: { createdAt: 'asc' } })
    const message = { content: privateMessage, requestId: randomUUID() }
    await request(messages, 201, post(admin, message))
    await request(messages, 201, post(admin, message))
    assert.equal((await outbox()).length, 1)
    await prisma.messagingVerification.update({ where: { patientProfileId: profile.id }, data: { linkedUserId: other.id } })
    await processSmsQueue(10, send)
    assert.equal((await outbox())[0].status, 'CANCELLED')
    await prisma.messagingVerification.update({ where: { patientProfileId: profile.id }, data: { linkedUserId: patient.id } })
    await request(messages, 201, post(admin, { ...message, requestId: randomUUID() }))
    await processSmsQueue(10, send)
    assert.equal((await outbox())[1].status, 'SUBMITTED')
    assert.match(sent.at(-1).body, /You have a new private message/)
    assert.ok(!sent.some(({ body }) => body.includes(privateMessage)))
    assert.equal((await (await request('/notifications', 200, { actor: patient })).json()).items.filter(({ type }) => type === 'PATIENT_MESSAGE').length, 2)

    const fixtureOrder = await prisma.order.create({ data: {
      number: 'SMS-' + randomUUID().slice(0, 12), userId: patient.id, checkoutCartId: randomUUID(), idempotencyKey: randomUUID(),
      requestDigest: 'a'.repeat(64), fullName: 'Fictional order', email: patientEmail, phone, method: 'PICKUP',
      instructions: '', subtotalCents: 500, shippingCents: 0, taxCents: 0, totalCents: 500, expiresAt: new Date(Date.now() + 60000),
    } })
    await prisma.$transaction((tx) => transitionOrder(tx, fixtureOrder, 'PROCESSING', 'Synthetic unpaid transition'))
    assert.equal(await prisma.smsJob.count({ where: { resourceId: fixtureOrder.id } }), 0)
    await prisma.$transaction((tx) => transitionOrder(tx, fixtureOrder, 'CONFIRMED', 'Synthetic payment', undefined, { paid: true }))
    assert.equal(await prisma.smsJob.count({ where: { resourceId: fixtureOrder.id, event: 'ORDER_PAID' } }), 1)
    await processSmsQueue(10, send)

    const queueOptOut = 'synthetic-optout'
    await enqueueNotice(queueOptOut)
    const inbound = '/sms/twilio/inbound'
    const stop = { MessageSid: 'SM' + '4'.repeat(32), From: phone, OptOutType: 'STOP' }
    await webhook(inbound, stop, 403, false)
    await webhook(inbound, stop, 200)
    await webhook(inbound, stop, 200)
    assert.equal((await prisma.smsJob.findUniqueOrThrow({ where: { eventKey: queueOptOut } })).status, 'CANCELLED')
    assert.equal((await (await request(prefs, 200, { actor: patient })).json()).optedIn, false)
    await request(prefs, 409, userAction({ ...select, optIn: true }))
    await webhook(inbound, { ...stop, MessageSid: 'SM' + '5'.repeat(32), OptOutType: 'START' }, 200)
    assert.equal((await (await request(prefs, 200, { actor: patient })).json()).optedIn, false)
    await request(prefs, 200, userAction({ ...select, optIn: true, categories: ['ORDERS'] }))
    assert.equal(await enqueueNotice('synthetic-category-disabled'), 0)
    await request(prefs, 200, userAction(select))
    const report = await (await request(management + '?search=0174', 200, { actor: admin })).text()
    assert.doesNotMatch(report, /\+12125550174|fictional-patient/)
    assert.match(report, /DELIVERED/)
    process.env.NODE_ENV = 'production'
    assert.equal(smsMode(), 'disabled')
    process.env.NODE_ENV = 'test'
    environment.SMS_PROVIDER = 'twilio'
    assert.equal(smsMode(), 'disabled')
    await request(prefs + '/verification', 503, post(patient))
  } finally {
    await new Promise((resolve) => originServer.close(resolve))
    await prisma.$disconnect()
  }
})
