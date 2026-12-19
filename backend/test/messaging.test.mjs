import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'

test('verified private conversations, durable alerts, ownership and isolation', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const photoDir = await mkdtemp(join(tmpdir(), 'vivaderma-messaging-test-'))
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, CORS_ORIGINS: origin, AUTH_COOKIE_SECURE: 'true',
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'), PATIENT_PHOTO_DIR: photoDir, PRIVATE_PHOTO_WRITES: 'integrity-v1',
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { dispatchNotifications, enqueueNotifications } = await import('../dist/services/in-app-notifications.js')
  const tag = randomUUID().slice(0, 8)
  const email = (role) => `messaging-${role}-${tag}@example.test`
  const emails = ['admin', 'second-admin', 'first', 'other'].map(email)
  const password = randomBytes(24).toString('hex')
  const profiles = []
  const staff = '/admin/patient-messages'
  const portal = '/account/messages'
  let server
  let base

  async function start() {
    server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    base = `http://127.0.0.1:${server.address().port}/api`
  }
  async function stop() {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  async function request(path, expected, { method = 'GET', data, cookie, requestOrigin = origin, identity } = {}) {
    const multipart = data instanceof FormData
    const response = await fixtureFetch(base + path, {
      method,
      headers: {
        Origin: requestOrigin, ...(cookie && { Cookie: cookie }), ...(data && !multipart && { 'Content-Type': 'application/json' }),
        ...(identity && { 'X-Private-Identity': identity }),
      },
      body: multipart ? data : data ? JSON.stringify(data) : undefined,
    })
    assert.equal(response.status, expected, `${method} ${path}: ${expected === response.status ? '' : await response.text()}`)
    return response
  }
  const json = async (...args) => (await request(...args)).json()
  const post = (cookie, data, method = 'POST') => ({ method, data, cookie })
  const cookieFrom = (res) => res.headers.getSetCookie()[0].split(';')[0]
  const sign = async (label, admin = false) => cookieFrom(await request('/auth/' + (admin ? 'login' : 'register'), admin ? 200 : 201,
    post(undefined, { ...(!admin ? { fullName: 'Fictional ' + label + ' ' + tag } : {}), email: email(label), password })))
  const alertPage = (cookie) => json('/notifications?limit=50', 200, { cookie })
  const message = (content, requestId = randomUUID()) => ({ content, requestId })
  const accountConversation = (id) => portal + '/conversations/' + id
  const adminConversation = (id) => staff + '/conversations/' + id
  try {
    await start()
    const hash = await hashPassword(password)
    const { id: adminId } = await prisma.user.create({ data: { fullName: 'Fictional Manager', email: email('admin'), role: 'ADMIN', passwordHash: hash } })
    const { id: admin2Id } = await prisma.user.create({ data: { fullName: 'Fictional Second Manager', email: email('second-admin'), role: 'ADMIN', passwordHash: hash } })
    const admin = await sign('admin', true)
    const admin2 = await sign('second-admin', true)
    const a = await sign('first')
    const b = await sign('other')
    await verifiedPatient(prisma, email('first'))
    await verifiedPatient(prisma, email('other'))
    const { user: userA } = await json('/auth/me', 200, { cookie: a })
    const { user: userB } = await json('/auth/me', 200, { cookie: b })
    const { id: patientA } = await json('/account/profile', 200, { cookie: a })
    const { id: patientB } = await json('/account/profile', 200, { cookie: b })
    profiles.push(patientA, patientB)
    const unlinked = await prisma.patientProfile.create({ data: { fullName: 'Fictional Unlinked ' + tag, email: email('first') } })
    profiles.push(unlinked.id)
    const startPath = (id) => staff + '/patients/' + id + '/conversation'
    const verifyPath = (id) => staff + '/patients/' + id + '/verify'
    const generate = (cookie) => json(portal + '/verify-code', 201, post(cookie, {}))

    await request('/notifications', 401)
    await request('/notifications/read-all', 401, post(undefined))
    await request(portal + '/conversation', 401)
    await request(portal + '/conversation', 403, { cookie: admin })
    await request(staff + '/conversations', 403, { cookie: a })
    assert.equal((await json(staff + '/patients/' + unlinked.id, 200, { cookie: admin })).hasAccount, false)
    assert.equal((await json(portal + '/conversation', 200, { cookie: a })).eligible, false)
    await request(startPath(unlinked.id), 409, post(admin))
    await request(startPath(patientA), 409, post(admin))
    await request(verifyPath(unlinked.id), 409, post(admin, { code: '00000000' }))
    await request(verifyPath(patientA), 403, post(a, { code: '00000000' }))
    assert.equal((await json(staff + '/patients?search=' + tag + '&limit=1', 200, { cookie: admin })).total, 3)

    const firstCode = await generate(a)
    assert.match(firstCode.code, /^\d{8}$/)
    assert.ok(!JSON.stringify(await prisma.messagingVerification.findUnique({ where: { patientProfileId: patientA } })).includes(firstCode.code))
    await prisma.messagingVerification.update({ where: { patientProfileId: patientA }, data: { expiresAt: new Date(Date.now() - 1000) } })
    await request(verifyPath(patientA), 400, post(admin, { code: firstCode.code }))
    const codeA = await generate(a)
    await request(verifyPath(patientB), 400, post(admin, { code: codeA.code }))
    await request(verifyPath(patientA), 200, post(admin, { code: codeA.code }))
    await request(verifyPath(patientA), 409, post(admin, { code: codeA.code }))
    const codeB = await generate(b)
    await request(verifyPath(patientB), 200, post(admin, { code: codeB.code }))
    const [conversation, duplicate] = await Promise.all([1, 2].map(() => json(startPath(patientA), 201, post(admin))))
    assert.equal(conversation.id, duplicate.id)
    const foreign = await json(startPath(patientB), 201, post(admin))
    const adminThread = adminConversation(conversation.id)
    const own = accountConversation(conversation.id)
    const otherThread = accountConversation(foreign.id)
    assert.deepEqual(await json(portal + '/conversation', 200, { cookie: a }), { eligible: true, conversationId: conversation.id })
    await request(own, 404, { cookie: b })
    await request(otherThread, 404, { cookie: a })
    await request(own + '/messages', 404, post(b, message('Unauthorized fictional message')))
    await request(own, 409, { cookie: b, identity: userA.id })
    await request(adminThread, 403, { cookie: b })
    await request(adminThread + '/messages', 400, post(admin, { ...message('Fictional spoof'), senderRole: 'PATIENT', senderId: userB.id }))
    await request(adminThread + '/messages', 400, post(admin, message('   ')))
    await request(adminThread + '/messages', 400, post(admin, message('x'.repeat(4001))))
    await request(adminThread + '/messages', 403, { ...post(admin, message('Wrong origin')), requestOrigin: 'https://elsewhere.example.test' })

    const literal = '<img src=x onerror="window.fixtureExecuted=1"> fictional text'
    const first = message(literal)
    const sent = await Promise.all([1, 2].map(() => json(adminThread + '/messages', 201, post(admin, first))))
    assert.equal(sent[0].id, sent[1].id)
    await request(adminThread + '/messages', 409, post(admin, { ...first, content: 'Edited' }))
    for (const content of ['Fictional second message', 'Fictional third message', 'Fictional fourth message']) {
      await request(adminThread + '/messages', 201, post(admin, message(content)))
    }
    assert.equal(await prisma.notification.count({ where: { recipientId: userA.id } }), 0)
    assert.equal(await prisma.notificationJob.count({ where: { recipientId: userA.id } }), 4)
    await stop()
    await prisma.$disconnect()
    await start()
    const newest = await json(own + '?limit=2', 200, { cookie: a })
    assert.equal(newest.unread, 4)
    assert.ok(newest.before)
    const older = await json(own + '?limit=2&before=' + newest.before, 200, { cookie: a })
    assert.equal(older.items[0].content, literal)
    assert.equal(older.items[0].senderRole, 'ADMIN')
    assert.equal(older.items[0].senderId, undefined)
    assert.equal(older.before, null)
    assert.equal((await request(own, 200, { cookie: a })).headers.get('cache-control'), 'no-store')
    const inbox = await json(staff + '/conversations?search=' + tag + '&limit=1&page=2', 200, { cookie: admin })
    assert.equal(inbox.total, 2)
    assert.equal(inbox.items.length, 1)
    const foreignMessage = await json(adminConversation(foreign.id) + '/messages', 201, post(admin, message('Fictional other patient message')))
    await request(own + '?before=' + foreignMessage.id, 404, { cookie: a })
    await request(own + '/read', 404, post(a, { through: foreignMessage.id }))
    await request(own + '/read', 404, post(b, { through: sent[0].id }))
    await request(own + '/read', 404, post(a, { viewed: [sent[0].id, foreignMessage.id] }))
    assert.equal((await alertPage(a)).unread, 4)
    await request(own + '/read', 204, post(a, { viewed: [sent[0].id, sent[0].id] }))
    const firstAlert = (await alertPage(a)).items.find(({ readAt }) => readAt)
    assert.ok(firstAlert)
    assert.equal((await alertPage(a)).unread, 3)
    assert.equal((await json(own, 200, { cookie: a })).unread, 3)
    const exactPage = await json(own, 200, { cookie: a })
    assert.equal(exactPage.items.find(({ id }) => id === sent[0].id).viewed, true)
    assert.equal(exactPage.items.at(-1).viewed, false)
    const readPage = await json('/notifications?filter=read&limit=1', 200, { cookie: a })
    assert.equal(readPage.total, 1)
    assert.equal(readPage.unread, 3)
    assert.equal(readPage.items[0].id, firstAlert.id)
    const unreadPage = await json('/notifications?filter=unread&page=2&limit=2', 200, { cookie: a })
    assert.equal(unreadPage.total, 3)
    assert.equal(unreadPage.unread, 3)
    assert.equal(unreadPage.items.length, 1)
    assert.ok(unreadPage.items.every(({ readAt }) => readAt === null))
    const noReadAccess = await json('/notifications?filter=read', 200, { cookie: b })
    assert.ok(noReadAccess.items.every(({ id }) => id !== firstAlert.id))
    await request('/notifications?filter=bogus', 400, { cookie: a })

    await request(own + '/read', 204, post(a, { through: newest.items.at(-1).id }))
    await request(own + '/read', 204, post(a, { through: newest.items.at(-1).id }))
    assert.equal((await json(own, 200, { cookie: a })).unread, 0)
    assert.ok((await json(adminThread, 200, { cookie: admin })).items.every(({ readAt }) => readAt))

    const reply = await json(own + '/messages', 201, post(a, message('Fictional reply that must stay out of notification previews')))
    const adminUnread = await json(staff + '/conversations?search=' + tag, 200, { cookie: admin })
    assert.equal(adminUnread.items.find(({ id }) => id === conversation.id).unread, 1)
    const unreadInbox = await json(staff + '/conversations?filter=unread&limit=1&search=' + tag, 200, { cookie: admin })
    assert.equal(unreadInbox.total, 1)
    assert.equal(unreadInbox.items[0].id, conversation.id)
    assert.equal(unreadInbox.items[0].latest.senderRole, 'PATIENT')
    assert.doesNotMatch(JSON.stringify(unreadInbox), /content|Fictional private/)
    await request(staff + '/conversations?filter=unread', 403, { cookie: a })
    await request(staff + '/conversations?filter=bogus', 400, { cookie: admin })
    await request(adminThread + '/read', 204, post(admin2, { through: reply.id }))
    assert.equal((await json(adminThread, 200, { cookie: admin })).unread, 1)
    assert.equal((await json(adminThread, 200, { cookie: admin2 })).unread, 0)
    assert.ok((await json(own, 200, { cookie: a })).items.find(({ id }) => id === reply.id).readAt)
    assert.equal((await alertPage(admin2)).items.find(({ href }) => href === '/admin/patient-messages/' + conversation.id).type, 'PATIENT_MESSAGE')
    assert.equal(await prisma.messageReadReceipt.count({ where: { userId: admin2Id, messageId: reply.id } }), 1)
    assert.equal((await alertPage(admin2)).unread, 0)
    assert.equal((await alertPage(admin)).unread, 1)

    const alert = await alertPage(a)
    assert.equal(alert.unread, 0)
    assert.ok(!JSON.stringify(alert).includes(literal))
    assert.ok(alert.items.every(({ href }) => href === '/account/messages'))
    assert.equal((await request('/notifications', 200, { cookie: a })).headers.get('cache-control'), 'no-store')
    await request('/notifications/' + alert.items[0].id + '/read', 404, post(b))
    await request('/notifications/' + alert.items[0].id + '/read', 204, post(a))
    assert.equal((await alertPage(a)).unread, 0)
    await request('/notifications/read-all', 204, post(b))
    assert.equal((await alertPage(b)).unread, 0) // Includes the committed job that had not yet been delivered.
    const eventKey = 'message:' + sent[0].id
    await prisma.$transaction((tx) => enqueueNotifications(tx, [userA.id], { type: 'PATIENT_MESSAGE', eventKey, resourceId: conversation.id }))
    await assert.rejects(prisma.$transaction(async (tx) => {
      await enqueueNotifications(tx, [userA.id], { type: 'PATIENT_MESSAGE', eventKey: 'rollback:test', resourceId: conversation.id })
      throw new Error('Fictional operation rolled back')
    }))
    await dispatchNotifications()
    assert.equal((await alertPage(a)).total, 4)

    const clinical = '/admin/patients/' + patientA
    const visit = await json(clinical + '/visits', 201, post(admin, {
      appointmentId: null, visitDate: '2026-12-11', reason: 'Fictional secret visit', skinAssessment: '', treatment: '', progress: '',
      recommendations: 'Fictional recommendation', followUpDate: null, privateNote: 'Fictional private note',
    }))
    const plan = await json(clinical + '/care-plans', 201, post(admin, {
      title: 'Fictional care plan', visitRecordId: visit.id, instructions: '', precautions: '',
      morning: [{ product: 'Fictional product', amount: '', instructions: 'Fictional usage', frequency: 'Daily' }], evening: [],
    }))
    const pic = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#eee6da' } }).png().toBuffer()
    const form = new FormData()
    form.set('photo', new Blob([pic], { type: 'image/png' }), 'synthetic.png')
    for (const [key, value] of Object.entries({ photoDate: '2026-12-11', type: 'PROGRESS', angle: 'FRONT', description: 'Fictional private photograph' })) form.set(key, value)
    const photo = await json(clinical + '/photos', 201, post(admin, form))
    assert.equal((await alertPage(a)).total, 4)
    for (const path of ['/visits/' + visit.id, '/care-plans/' + plan.id, '/photos/' + photo.id]) {
      await request(clinical + path + '/publish', 204, post(admin))
      await request(clinical + path + '/publish', 409, post(admin))
    }
    for (const [date, terminal] of [['1999-12-29', 'COMPLETED'], ['1999-12-30', 'CANCELLED']]) {
      const appointment = await prisma.appointment.create({ data: {
        patientProfileId: patientA, treatmentId: 'customized', treatmentName: 'Fictional treatment', treatmentDuration: 60,
        appointmentDate: new Date(date), startsAt: new Date(date + 'T14:00:00Z'), endsAt: new Date(date + 'T15:00:00Z'),
        email: email('first'), phone: '2125550101', clientName: 'Fictional first patient',
      } })
      const path = '/admin/appointments/' + appointment.id + '/status'
      await request(path, 204, post(admin, { status: 'CONFIRMED' }, 'PATCH'))
      await request(path, 204, post(admin, { status: terminal }, 'PATCH'))
      assert.equal((await json('/account/appointments?record=' + appointment.id, 200, { cookie: a })).total, 1)
      assert.equal((await json('/account/appointments?record=' + appointment.id, 200, { cookie: b })).total, 0)
    }
    const publications = await alertPage(a)
    assert.equal(publications.total, 11)
    const byType = new Map(publications.items.map((item) => [item.type, item]))
    assert.equal(byType.get('VISIT_PUBLISHED').href, '/account/treatment-history?record=' + visit.id)
    assert.equal(byType.get('SKINCARE_PLAN_PUBLISHED').href, '/account/skincare-routine?record=' + plan.id)
    assert.equal(byType.get('PRIVATE_PHOTO_PUBLISHED').href, '/account/photos?record=' + photo.id)
    assert.ok(byType.has('APPOINTMENT_CONFIRMED') && byType.has('APPOINTMENT_UPDATED') && byType.has('APPOINTMENT_CANCELLED'))
    assert.doesNotMatch(JSON.stringify(publications), /secret visit|private note|Fictional recommendation|private photograph|Fictional treatment/)
    await prisma.messagingVerification.update({ where: { patientProfileId: patientA }, data: { linkedUserId: userB.id } })
    await request(own, 404, { cookie: a })
    await request(adminThread, 404, { cookie: admin })
    assert.equal((await json(staff + '/conversations?search=' + tag, 200, { cookie: admin })).total, 1)
    await prisma.messagingVerification.update({ where: { patientProfileId: patientA }, data: { linkedUserId: userA.id } })
    await request('/auth/logout', 204, post(a))
    await request(own, 401, { cookie: a })
    await request('/notifications', 409, { cookie: b, identity: userA.id })
    assert.equal((await alertPage(b)).total, 1)
    assert.ok(await prisma.adminStatusChange.count({ where: { adminId, resource: 'PATIENT_MESSAGE' } }) > 0)
    assert.doesNotMatch(JSON.stringify(await prisma.adminStatusChange.findMany({ where: { adminId } })), /fixtureExecuted|Fictional fourth message/)
  } finally {
    await stop()
    try {
      const conversationWhere = { patientProfileId: { in: profiles } }
      const ids = (await prisma.conversation.findMany({ where: conversationWhere, select: { id: true } })).map(({ id }) => id)
      const users = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map(({ id }) => id)
      const userWhere = { OR: [{ recipientId: { in: users } }, { resourceId: { in: ids } }] }
      await prisma.notification.deleteMany({ where: userWhere })
      await prisma.notificationJob.deleteMany({ where: userWhere })
      await prisma.message.deleteMany({ where: { conversationId: { in: ids } } })
      await prisma.conversation.deleteMany({ where: conversationWhere })
      await prisma.adminStatusChange.deleteMany({ where: { adminId: { in: users } } })
      await prisma.patientPhoto.deleteMany({ where: conversationWhere })
      await prisma.carePlanStep.deleteMany({ where: { carePlan: conversationWhere } })
      await prisma.carePlan.deleteMany({ where: conversationWhere })
      await prisma.privateClinicalNote.deleteMany({ where: { visit: conversationWhere } })
      await prisma.visitRecord.deleteMany({ where: conversationWhere })
      await prisma.appointment.deleteMany({ where: conversationWhere })
      await prisma.patientProfile.deleteMany({ where: { id: { in: profiles } } })
      await prisma.user.deleteMany({ where: { email: { in: emails } } })
    } finally {
      await prisma.$disconnect()
      await rm(photoDir, { recursive: true, force: true })
    }
  }
})
