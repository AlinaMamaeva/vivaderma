import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('account links, in-person linking, one-time recovery and server-side session revocation', { timeout: 45000 }, async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const origin = 'https://accounts.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, CORS_ORIGINS: origin, NODE_ENV: 'test', AUTH_COOKIE_SECURE: 'true',
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'), ACCOUNT_EMAIL_PROVIDER: 'mock',
    ACCOUNT_EMAIL_ORIGIN: origin, ACCOUNT_EMAIL_SECRET: randomBytes(32).toString('hex'),
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { accountEmailMode, deriveAccountToken, digestAction, processAccountEmails } = await import('../dist/services/account-email.js')
  const { processAccountIntake } = await import('../dist/services/account-intake.js')
  const { requestAccountEmail } = await import('../dist/services/account-security.js')
  const { environment } = await import('../dist/config/environment.js')
  const password = randomBytes(22).toString('hex')
  const nextPassword = randomBytes(22).toString('hex')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`
  const security = '/auth/security'
  const emails = ['patient', 'other', 'admin'].map((role) => role + '-' + randomUUID() + '@example.test')

  async function request(path, expected, { actor, data, method = data ? 'POST' : 'GET', from = origin } = {}) {
    const response = await fixtureFetch(base + path, { method, headers: { Origin: from,
      ...(actor && { Cookie: actor.cookie, 'X-Private-Identity': actor.id }),
      ...(data && { 'Content-Type': 'application/json' }),
    }, body: data ? JSON.stringify(data) : undefined })
    if (expected !== undefined) assert.equal(response.status, expected, `${path}: ${response.status === expected ? '' : await response.text()}`)
    return response
  }
  const json = async (...args) => (await request(...args)).json()
  async function sign(index, register, secret = password) {
    const data = { email: emails[index], password: secret, ...(register && { fullName: 'Fictional account' }) }
    const response = await request('/auth/' + (register ? 'register' : 'login'), register ? 201 : 200, { data })
    const state = await response.json()
    return { cookie: response.headers.getSetCookie()[0].split(';')[0], id: state.user.id }
  }
  async function latest(kind, extra) {
    return await prisma.accountAction.findFirstOrThrow({ where: { kind, ...extra }, orderBy: { createdAt: 'desc' } })
  }
  const tokenFor = (action) => deriveAccountToken(action.id, action.kind)
  const expire = (action) => prisma.accountAction.update({ where: { id: action.id }, data: { expiresAt: new Date(0) } })

  const localOrigin = 'http://localhost:5174'
  const script = fileURLToPath(new URL('../dist/scripts/mock-account-link.js', import.meta.url))
  const readMockInvite = (mode = 'development') => promisify(execFile)(process.execPath, [script, emails[0], 'invite'], {
    env: { ...process.env, NODE_ENV: mode, CORS_ORIGINS: localOrigin, ACCOUNT_EMAIL_ORIGIN: localOrigin },
  })
  const tokenFromLink = (output) => {
    const url = new URL(output.trim())
    assert.equal(url.origin, localOrigin)
    assert.equal(url.pathname, '/accept-invitation')
    return new URLSearchParams(url.hash.slice(1)).get('token')
  }
  const unavailable = { stderr: /No valid pending mock invitation/ }

  try {
    await prisma.user.create({ data: { role: 'ADMIN', email: emails[2], fullName: 'Fictional administrator', passwordHash: await hashPassword(password) } })
    const admin = await sign(2, false)
    let patient = await sign(0, true)
    const other = await sign(1, true)
    // These are explicit compatibility fixtures for accounts created before
    // verified registration. Their old email-verification flow must still work.
    await prisma.user.updateMany({ where: { id: { in: [patient.id, other.id] } }, data: { emailVerifiedAt: null } })
    await requestAccountEmail(emails[0], 'VERIFY', 'en')
    await requestAccountEmail(emails[1], 'VERIFY', 'en')
    const settings = await json(security + '/settings', 200, { actor: patient })
    assert.equal(settings.emailVerifiedAt, null)
    assert.equal(settings.sessions[0].current, true)
    assert.doesNotMatch(JSON.stringify(settings), /vivaderma-session|passwordHash/)
    await request('/account/visits', 403, { actor: patient })
    let verification = await latest('VERIFY', { userId: patient.id })
    assert.equal(verification.digest, digestAction(tokenFor(verification)))
    const beforeRotation = tokenFor(verification)
    const emailSecret = environment.ACCOUNT_EMAIL_SECRET
    environment.ACCOUNT_EMAIL_SECRET = randomBytes(32).toString('hex')
    await request(security + '/verify-email', 400, { actor: patient, data: { token: beforeRotation } })
    environment.ACCOUNT_EMAIL_SECRET = emailSecret

    const outbound = []
    const rejectTemporarily = async (id, message) => {
      outbound.push({ id, message })
      return new Response(null, { status: 503 })
    }
    // The worker claims the oldest due job globally. Give this fictional job
    // a unique first position, even when older jobs exist in a test database.
    const { _min } = await prisma.accountEmailJob.aggregate({
      where: { status: { in: ['PENDING', 'PROCESSING'] }, attempts: { lt: 5 } }, _min: { dueAt: true },
    })
    const firstDue = new Date(Math.min(0, _min.dueAt?.getTime() ?? 0) - 1)
    await prisma.accountEmailJob.update({ where: { actionId: verification.id }, data: { dueAt: firstDue } })
    await processAccountEmails(1, rejectTemporarily)
    const job = await prisma.accountEmailJob.findUniqueOrThrow({ where: { actionId: verification.id } })
    assert.equal(job.attempts, 1)
    assert.equal(job.status, 'PENDING')
    assert.deepEqual(outbound.map(({ id }) => id), [verification.id])
    assert.match(outbound[0].message.text, /\/verify-email#token=/)
    assert.doesNotMatch(JSON.stringify(job), new RegExp(tokenFor(verification)))
    await prisma.accountEmailJob.update({ where: { actionId: verification.id }, data: { status: 'PROCESSING', dueAt: firstDue, leaseId: randomUUID() } })
    const reclaimed = []
    const accept = async id => { reclaimed.push(id); return new Response(null, { status: 202 }) }
    await Promise.all([processAccountEmails(1, accept), processAccountEmails(1, accept)])
    const recovered = await prisma.accountEmailJob.findUniqueOrThrow({ where: { actionId: verification.id } })
    assert.equal(recovered.attempts, 2)
    assert.equal(recovered.status, 'SENT')
    assert.equal(reclaimed.filter(id => id === verification.id).length, 1)
    await expire(verification)
    await request(security + '/verify-email', 400, { actor: patient, data: { token: tokenFor(verification) } })
    await request(security + '/resend-verification', 204, { actor: patient, data: {} })
    assert.equal(await prisma.accountAction.count({ where: { userId: patient.id, kind: 'VERIFY' } }), 1)
    await prisma.accountAction.update({ where: { id: verification.id }, data: { createdAt: new Date(Date.now() - 61_000) } })
    await request(security + '/resend-verification', 204, { actor: patient, data: {} })
    verification = await latest('VERIFY', { userId: patient.id })
    await request(security + '/verify-email', 400, { actor: other, data: { token: tokenFor(verification) } })
    await request(security + '/verify-email', 204, { actor: patient, data: { token: tokenFor(verification) } })
    await request(security + '/verify-email', 400, { actor: patient, data: { token: tokenFor(verification) } })
    await request('/account/visits', 403, { actor: patient })
    const otherVerify = await latest('VERIFY', { userId: other.id })
    await request(security + '/verify-email', 204, { actor: other, data: { token: tokenFor(otherVerify) } })

    const profile = await prisma.patientProfile.create({ data: { fullName: 'Fictional clinic profile', email: emails[0] } })
    const another = await prisma.patientProfile.create({ data: { fullName: 'Fictional different profile', email: emails[1] } })
    const apiProfile = '/admin/patients/' + profile.id
    const ap = apiProfile + '/invitations'
    const visit = { appointmentId: null, visitDate: '2026-12-11', reason: 'Fictional visit reason',
      skinAssessment: 'Fictional observation', treatment: 'Fictional treatment', progress: 'Fictional progress',
      recommendations: 'Fictional recommendation', followUpDate: null, privateNote: 'Fictional confidential note' }
    const published = await json(apiProfile + '/visits', 201, { actor: admin, data: visit })
    await request(apiProfile + '/visits/' + published.id + '/publish', 204, { actor: admin, method: 'POST' })
    const draft = await json(apiProfile + '/visits', 201, { actor: admin, data: { ...visit, reason: 'Fictional unpublished draft' } })
    await request(ap, 403, { actor: patient })
    const concurrent = await Promise.all([1, 2].map(() => request(ap, undefined, { actor: admin, data: {} })))
    assert.deepEqual(concurrent.map((row) => row.status).sort(), [201, 409])
    let invite = await latest('INVITE', { patientId: profile.id })
    assert.ok(!(await (await request(ap, 200, { actor: admin })).text()).includes(tokenFor(invite)))
    assert.equal(tokenFromLink((await readMockInvite()).stdout), tokenFor(invite))
    await assert.rejects(readMockInvite('production'), { stderr: /only with the development mock/ })
    await expire(invite)
    await assert.rejects(readMockInvite(), unavailable)
    await request(security + '/invitations/accept', 400, { actor: patient, data: { token: tokenFor(invite) } })
    assert.equal((await json(ap, 200, { actor: admin })).items[0].state, 'EXPIRED')
    await request(ap, 201, { actor: admin, data: { resend: true, language: 'ru' } })
    invite = await latest('INVITE', { patientId: profile.id })
    await request(ap + '/' + invite.id, 204, { actor: admin, method: 'DELETE' })
    await assert.rejects(readMockInvite(), unavailable)
    await request(security + '/invitations/accept', 400, { actor: patient, data: { token: tokenFor(invite) } })
    await request(ap, 201, { actor: admin, data: {} })
    invite = await latest('INVITE', { patientId: profile.id })
    const mockToken = tokenFromLink((await readMockInvite()).stdout)
    await request(security + '/invitations/accept', 400, { actor: other, data: { token: mockToken } })
    await request(security + '/invitations/accept', 204, { actor: patient, data: { token: mockToken } })
    await assert.rejects(readMockInvite(), unavailable)
    await request(security + '/invitations/accept', 400, { actor: patient, data: { token: tokenFor(invite) } })
    await request('/account/visits', 403, { actor: patient })
    assert.equal((await prisma.patientProfile.findUniqueOrThrow({ where: { id: profile.id } })).userId, null)
    const { code } = await json(security + '/invitations/' + invite.id + '/code', 200, { actor: patient, data: {} })
    const linkData = { code, confirmedIdentity: true }
    const link = ap + '/' + invite.id + '/link'
    await request(link, 400, { actor: admin, data: { code, confirmedIdentity: false } })
    await request('/admin/patients/' + another.id + '/invitations/' + invite.id + '/link', 400, { actor: admin, data: linkData })
    const approvals = await Promise.all([1, 2].map(() => request(link, undefined, { actor: admin, data: linkData })))
    assert.deepEqual(approvals.map((row) => row.status).sort(), [204, 400])
    assert.equal((await json('/account/profile', 200, { actor: patient })).id, profile.id)
    const actualVisits = await json('/account/visits', 200, { actor: patient })
    assert.deepEqual(actualVisits.map(({ id }) => id), [published.id])
    assert.equal(actualVisits[0].recommendations, visit.recommendations)
    assert.doesNotMatch(JSON.stringify(actualVisits), /privateNote|Fictional confidential note|Fictional unpublished draft/)
    await request('/account/visits/' + draft.id, 404, { actor: patient })
    await request('/account/visits', 403, { actor: other })
    const { code: oldWorkflow } = await json('/account/messages/verify-code', 201, { actor: other, data: {} })
    const { id: otherProfile } = await json('/account/profile', 200, { actor: other })
    await request('/admin/patient-messages/patients/' + otherProfile + '/verify', 200, { actor: admin, data: { code: oldWorkflow } })
    await request('/account/visits', 200, { actor: other })
    assert.equal(await prisma.adminStatusChange.count({ where: { resource: 'PATIENT_ACCOUNT_LINK', recordId: profile.id } }), 1)
    const secondInvitePath = '/admin/patients/' + another.id + '/invitations'
    await request(secondInvitePath, 201, { actor: admin, data: {} })
    const conflicting = await latest('INVITE', { patientId: another.id })
    await request(security + '/invitations/accept', 204, { actor: other, data: { token: tokenFor(conflicting) } })
    const conflictingCode = await json(security + '/invitations/' + conflicting.id + '/code', 200, { actor: other, data: {} })
    await request(secondInvitePath + '/' + conflicting.id + '/link', 409, { actor: admin,
      data: { code: conflictingCode.code, confirmedIdentity: true } })
    assert.equal((await json('/account/profile', 200, { actor: other })).id, otherProfile)
    assert.equal((await prisma.patientProfile.findUniqueOrThrow({ where: { id: another.id } })).userId, null)
    assert.equal(await prisma.patientProfile.count({ where: { email: emails[0], retiredAt: { not: null } } }), 1)


    const none = await request(security + '/forgot-password', 204, { data: { email: 'missing@example.test' } })
    const real = await request(security + '/forgot-password', 204, { data: { email: emails[0] } })
    assert.equal(await real.text(), await none.text())
    await processAccountIntake()
    let reset = await latest('RESET', { userId: patient.id })
    await request(security + '/reset-password', 400, { data: { token: 'A'.repeat(43), password: nextPassword } })
    await expire(reset)
    await request(security + '/reset-password', 400, { data: { token: tokenFor(reset), password: nextPassword } })
    await prisma.accountAction.update({ where: { id: reset.id }, data: { createdAt: new Date(Date.now() - 61_000) } })
    await prisma.accountEmailIntake.updateMany({ where: { kind: 'RESET', email: emails[0] }, data: { requestedAt: new Date(Date.now() - 61_000) } })
    await request(security + '/forgot-password', 204, { data: { email: emails[0] } })
    await processAccountIntake()
    reset = await latest('RESET', { userId: patient.id })
    const oldSession = await sign(0, false)
    const resetData = { token: tokenFor(reset), password: nextPassword }
    const results = await Promise.all([1, 2].map(() => request(security + '/reset-password', undefined, { data: resetData })))
    assert.deepEqual(results.map((response) => response.status).sort(), [204, 400])
    await request('/auth/me', 401, { actor: patient })
    await request('/auth/me', 401, { actor: oldSession })
    await request(security + '/reset-password', 400, { data: resetData })
    assert.equal(await prisma.accountAction.count({ where: { userId: patient.id, kind: 'PASSWORD_CHANGED' } }), 1)
    await request('/auth/login', 401, { data: { email: emails[0], password } })
    patient = await sign(0, false, nextPassword)
    const browser2 = await sign(0, false, nextPassword)
    const list = await json(security + '/settings', 200, { actor: patient })
    const otherSession = list.sessions.find(({ current }) => !current)
    await request(security + '/sessions/' + otherSession.id, 204, { actor: other, method: 'DELETE' })
    await request('/auth/me', 200, { actor: browser2 })
    await request(security + '/sessions/' + otherSession.id, 204, { actor: patient, method: 'DELETE' })
    await request('/auth/me', 401, { actor: browser2 })
    await request(security + '/password', 401, { actor: patient, data: { current: password, password } })
    await request(security + '/password', 204, { actor: patient, data: { current: nextPassword, password } })
    await request('/auth/me', 401, { actor: patient })
    const signed = await sign(0, false)
    await request(security + '/sessions', 204, { actor: signed, method: 'DELETE' })
    await request('/auth/me', 401, { actor: signed })
    process.env.NODE_ENV = 'production'
    assert.equal(accountEmailMode(), 'disabled')
    assert.equal(await processAccountEmails(), undefined)
    process.env.NODE_ENV = 'test'
    environment.ACCOUNT_EMAIL_PROVIDER = 'disabled'
    assert.equal(accountEmailMode(), 'disabled')
    await request(security + '/forgot-password', 204, { data: { email: emails[0] } })
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await prisma.$disconnect()
  }
})
