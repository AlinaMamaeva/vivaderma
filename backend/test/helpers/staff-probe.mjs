import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { writeSync } from 'node:fs'
import { TOTP } from 'otpauth'

if (process.env.H3_ADDRESS) await probe()

async function probe() {
  const url = new URL(process.env.DATABASE_URL)
  assert.ok(process.env.NODE_ENV === 'test' && url.host === process.env.H3_ADDRESS &&
    url.hostname === '127.0.0.1' && url.port && url.port !== '5432' && !url.search && url.pathname === '/h3_probe')
  const local = fetch
  globalThis.fetch = async () => { throw Error('External transport forbidden') }
  const { app } = await import('../../dist/app.js')
  const { prisma: db } = await import('../../dist/config/database.js')
  const { hashPassword, issueSession, sessionFromToken } = await import('../../dist/services/auth.js')
  const { grantEnrollment, begin, finish, elevate, manage } = await import('../../dist/services/staff.js')
  const { matrix, permits } = await import('../../dist/middleware/staff.js')
  const { deriveAccountToken, digestAction } = await import('../../dist/services/account-email.js')
  const { resetAccountPassword } = await import('../../dist/services/account-security.js')
  // Forked contenders use independent Prisma pools. Exchange secrets over IPC only.
  if (process.send) {
    const [{ action, args, instant }] = await once(process, 'message')
    Date.now = () => instant
    try {
      const result = await ({ finish, elevate, manage, begin, grantEnrollment })[action](...args)
      process.send({ ok: true, result })
    } catch (error) {
      process.send({ ok: false, denied: error?.code === 'MFA_FAILED' })
    } finally { await db.$disconnect(); process.disconnect() }
    return
  }
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  const password = process.env.H3_MARKER
  const email = password + '@example.test'
  const cookie = token => '__Host-vivaderma-session=' + token
  const call = (path, token, body, method = body ? 'POST' : 'GET') => local(base + path, {
    method, headers: { origin: process.env.CORS_ORIGINS, 'content-type': 'application/json', cookie: token ? cookie(token) : '' },
    body: body && JSON.stringify(body),
  })
  const real = Date.now
  let now = real()
  Date.now = () => now
  const contender = async (action, ...args) => {
    const child = fork(new URL(import.meta.url), [], { timeout: 12000, stdio: ['ignore','inherit','inherit','ipc'] })
    const answer = once(child, 'message')
    const done = once(child, 'exit')
    child.send({ action, args, instant: now })
    const [status] = await done
    assert.equal(status, 0)
    const [response] = await answer
    if (!response.ok) {
      assert.ok(response.denied)
      throw Error('Expected denial')
    }
    return response.result
  }
  const unique = async jobs => {
    const results = await Promise.allSettled(jobs)
    for (const entry of results) {
      if (entry.status === 'rejected') assert.ok(entry.reason.message === 'Expected denial' || entry.reason.code === 'MFA_FAILED')
    }
    const passed = results.filter(result => result.status === 'fulfilled')
    assert.equal(passed.length, 1)
    return passed[0].value
  }
  try {
    const passwordHash = await hashPassword(password)
    const { id } = await db.user.create({ data: { role: 'ADMIN', fullName: password, email, passwordHash } })
    const where = { userId: id }
    const auth = () => begin(id, 0)
    const login = () => call('/auth/login', null, { email, password })
    const denied = status => assert.equal(status, 403)
    denied((await login()).status)
    assert.throws(() => denied(200))
    await assert.rejects(issueSession(id, 0))
    await assert.rejects(grantEnrollment(id, undefined, () => { throw Error('write failed') }))
    assert.equal(await db.staffAccess.count(), 0)
    const expired = await grantEnrollment(id)
    await db.staffAccess.update({ where, data: { grantUntil: new Date(0) } })
    await assert.rejects(begin(id, 0, expired))
    assert.equal((await (await login()).json()).mode, 'authorize')
    const grants = await Promise.all([contender('grantEnrollment', id), contender('grantEnrollment', id)])
    const pending = await unique(grants.map(value => contender('begin', id, 0, value)))
    const grant = grants[0]
    const keys = process.env.ADMIN_MFA_KEY
    for (const key of ['', 'bad', process.env.AUTH_JWT_SECRET]) {
      process.env.ADMIN_MFA_KEY = key
      await assert.rejects(auth())
    }
    process.env.ADMIN_MFA_KEY = keys
    await assert.rejects(begin(id, 0, grant))
    assert.equal(await db.authSession.count(), 0)
    assert.equal((await call('/admin/dashboard', pending.challenge)).status, 401)
    const otp = new TOTP({ secret: pending.manual })
    const code = () => otp.generate({ timestamp: now })
    const next = () => { now += 30000; return code() }
    await assert.rejects(finish(pending.challenge, otp.generate({ timestamp: now - 120000 })))
    const initial = await unique([1,2].map(() => contender('finish', pending.challenge, code())))
    assert.ok(!JSON.stringify((await call('/auth/me', initial.token)).headers).includes(pending.manual))
    const me = await (await call('/auth/me', initial.token)).json()
    assert.deepEqual(Object.keys(me.user).sort(), ['email','emailVerifiedAt','fullName','id','role','staffRole'])
    const untrusted = await local(base + '/auth/staff/activity', { method: 'POST', headers: { cookie: cookie(initial.token) } })
    denied(untrusted.status)
    const interrupted = await auth()
    const signedOut = await local(base + '/auth/logout', { method: 'POST', headers: {
      origin: process.env.CORS_ORIGINS, cookie: '__Host-vivaderma-session-challenge=' + interrupted.challenge,
    } })
    assert.equal(signedOut.headers.getSetCookie().length, 2)
    await assert.rejects(finish(interrupted.challenge, initial.recoveryCodes[1]))
    assert.equal(initial.recoveryCodes.length, 8)
    writeSync(3, [grant, pending.manual, pending.challenge, initial.token, ...initial.recoveryCodes].join('\n'))
    const stored = JSON.stringify(await db.staffAccess.findUnique({ where }))
    assert.ok(!stored.includes(pending.manual) && !stored.includes(initial.recoveryCodes[0]))
    const expiredLogin = await auth()
    await db.staffAccess.update({ where, data: { challengeUntil: new Date(0) } })
    await assert.rejects(finish(expiredLogin.challenge, code()))
    const loginFlow = await auth()
    await assert.rejects(finish(loginFlow.challenge, code()))
    now = Math.floor(now / 30000) * 30000 + 29999
    await assert.rejects(finish(loginFlow.challenge, otp.generate({ timestamp: now + 1 })))
    now++
    const token = code()
    const second = await unique([finish(loginFlow.challenge, token), finish(loginFlow.challenge, token)])
    assert.ok(initial.token !== second.token)
    const sid = (await sessionFromToken(second.token)).id
    const refund = '/admin/orders/' + randomUUID() + '/refunds'
    denied((await call(refund, second.token, {})).status)
    const fresh = next()
    await unique([1,2].map(() => contender('elevate', id, sid, fresh, 'refund')))
    await assert.rejects(elevate(id, sid, fresh, 'codes'))
    denied((await call('/auth/staff/codes', second.token, {})).status)
    denied((await call(refund, initial.token, {})).status)
    assert.equal((await call(refund, second.token, {})).status, 400)
    await db.authSession.update({ where: { id: sid }, data: { verifiedUntil: new Date(0) } })
    denied((await call(refund, second.token, {})).status)
    const recovery = await auth()
    process.env.ADMIN_MFA_KEY = keys === 'a'.repeat(64) ? 'b'.repeat(64) : 'a'.repeat(64)
    await assert.rejects(sessionFromToken(second.token))
    await assert.rejects(finish(recovery.challenge, initial.recoveryCodes[0]))
    await assert.rejects(grantEnrollment(id, initial.recoveryCodes[0]))
    process.env.ADMIN_MFA_KEY = keys
    const recovered = await unique([1,2].map(() => contender('finish', recovery.challenge, initial.recoveryCodes[0])))
    const { requireStep } = await import('../../dist/services/staff.js')
    await assert.rejects(db.$transaction(tx => requireStep(tx, id, sid, 'refund')))
    assert.equal(await sessionFromToken(second.token), null)
    const again = await auth()
    await assert.rejects(finish(again.challenge, initial.recoveryCodes[0]))
    const session = (await sessionFromToken(recovered.token)).id
    await elevate(id, session, next(), 'codes')
    await assert.rejects(elevate(id, session, code(), 'refund'))
    const replaced = await call('/auth/staff/codes', recovered.token, {})
    assert.equal(replaced.status, 200)
    const old = await auth()
    await assert.rejects(finish(old.challenge, initial.recoveryCodes[1]))
    await elevate(id, session, next(), 'staff')
    await assert.rejects(manage(id, session, id, { kind: 'staff', role: 'OWNER', active: false }))
    const target = await db.user.create({ data: { role: 'ADMIN', email: 'other@example.test', fullName: password, passwordHash } })
    await manage(id, session, target.id, { kind: 'staff', role: 'RECEPTIONIST', active: true })
    const other = await begin(target.id, 1, await grantEnrollment(target.id))
    const receptionist = await finish(other.challenge, new TOTP({ secret: other.manual }).generate({ timestamp: now }))
    denied((await call('/auth/staff/manage/' + id, receptionist.token, { kind: 'reset' })).status)
    denied((await call('/admin/patients/' + randomUUID() + '/photos/' + randomUUID() + '/content', receptionist.token)).status)
    const expected = { OWNER: ['owner','desk','schedule','care','shop','identity','refund'],
      RECEPTIONIST: ['desk','schedule'], CLINICIAN: ['care','schedule'], SHOP_MANAGER: ['shop'] }
    assert.equal(Object.keys(matrix).length, 95)
    for (const [role, grants] of Object.entries(expected)) {
      for (const permission of Object.values(matrix)) assert.equal(permits(role, permission), grants.includes(permission))
    }
    const order = await db.order.create({ data: {
      number: 'H3-TEST', checkoutCartId: randomUUID(), idempotencyKey: randomUUID(), requestDigest: 'a'.repeat(64),
      fullName: 'Fictional', email: 'test@example.test', phone: '+12025550100', instructions: '', method: 'PICKUP',
      subtotalCents: 500, totalCents: 500, taxCents: 0, shippingCents: 0, expiresAt: new Date(now),
      payment: { create: { stripeTaxId: password, stripeIntentId: password, live: false, frontendOrigin: 'https://example.test',
        amountCents: 500, expiresAt: new Date(now) } },
      history: { create: { status: 'PENDING_PAYMENT', payment: 'UNPAID', reason: password, adminId: id } },
    } })
    for (const role of ['RECEPTIONIST','SHOP_MANAGER','CLINICIAN']) {
      const staff = await db.user.create({ data: { role: 'ADMIN', fullName: 'Test', email: role+'@example.test',
        passwordHash, staff: { create: { role } } } })
      const setup = await begin(staff.id, 0, await grantEnrollment(staff.id))
      const { token } = await finish(setup.challenge, new TOTP({ secret: setup.manual }).generate({ timestamp: now }))
      for (const [entry, permission] of Object.entries(matrix)) {
        if (expected[role].includes(permission)) continue
        const [method, path] = entry.split(' ')
        const result = await call(path.replace(/:\w+/g, () => randomUUID()), token, undefined, method)
        denied(result.status)
        await result.body?.cancel()
      }
      if (role === 'SHOP_MANAGER') {
        const response = await call('/admin/orders/' + order.id, token)
        assert.equal(response.status, 200)
        const detail = await response.json()
        assert.ok(!JSON.stringify(detail).includes(password) && !detail.payment && !detail.history[0].adminId)
      }
      if (role === 'RECEPTIONIST') {
        const response = await call('/admin/appointments', token)
        assert.equal(response.status, 200)
        assert.doesNotMatch(await response.text(), /privateNote|medicalHistory|skinAssessment/)
      }
    }
    const replacementUser = await db.user.create({ data: { email: 'replace@example.test', role: 'ADMIN',
      fullName: 'Test', passwordHash, staff: { create: { role: 'CLINICIAN' } } } })
    const issued = await begin(replacementUser.id, 0, await grantEnrollment(replacementUser.id))
    const enrolled = await finish(issued.challenge, new TOTP({ secret: issued.manual }).generate({ timestamp: now }))
    const { openFactor, seal } = await import('../../dist/services/staff-crypto.js')
    const sealed = seal(id, issued.manual)
    assert.ok(sealed !== seal(id, issued.manual))
    assert.throws(() => openFactor(replacementUser.id, sealed))
    const corrupted = Buffer.from(sealed, 'base64')
    corrupted[corrupted.length - 1] ^= 1
    assert.throws(() => openFactor(id, corrupted.toString('base64')))
    await assert.rejects(grantEnrollment(replacementUser.id, enrolled.recoveryCodes[0], () => { throw Error('disk failure') }))
    assert.ok(await sessionFromToken(enrolled.token))
    const replacementGrant = await grantEnrollment(replacementUser.id, enrolled.recoveryCodes[0])
    assert.equal(await sessionFromToken(enrolled.token), null)
    await assert.rejects(grantEnrollment(replacementUser.id, enrolled.recoveryCodes[0]))
    assert.equal((await begin(replacementUser.id, 1, replacementGrant)).mode, 'enroll')
    const clinical = '/admin/patients/' + randomUUID() + '/visits'
    for (const path of [clinical, clinical + '/', clinical.replace('/visits','/VISITS'),
      clinical.replace('/patients','/%70atients'), clinical.replace('/visits','%2Fvisits'), '/admin/unknown',
      '/admin/dashboard', '/notifications', '/admin/patients//visits']) denied((await call(path, receptionist.token)).status)
    denied((await call(clinical, receptionist.token, undefined, 'HEAD')).status)
    denied((await call('/admin/unknown', recovered.token)).status)
    assert.ok((await call(clinical, recovered.token)).status !== 403)
    assert.ok(await db.accessEvent.count({ where: { outcome: 'DENIED', actor: target.id } }))
    assert.ok(await db.accessEvent.count({ where: { outcome: 'AUTHORIZED', actor: id, resource: 'visits_with_private_notes' } }))
    assert.ok(!JSON.stringify(await db.accessEvent.findMany()).includes(password))
    await elevate(id, session, next(), 'staff')
    await manage(id, session, target.id, { kind: 'staff', role: 'SHOP_MANAGER', active: false })
    assert.equal(await sessionFromToken(receptionist.token), null)
    await assert.rejects(begin(target.id, 2))
    await assert.rejects(grantEnrollment(id))
    await assert.rejects(grantEnrollment(id, initial.recoveryCodes[0]))
    await assert.rejects(grantEnrollment(target.id))
    const replacement = await begin(id, 0)
    await assert.rejects(finish(replacement.challenge, initial.recoveryCodes[1]))
    const before = await db.authSession.findUnique({ where: { id: session } })
    await call('/notifications', recovered.token)
    assert.equal(+(await db.authSession.findUnique({ where: { id: session } })).activityAt, +before.activityAt)
    await db.authSession.update({ where: { id: session }, data: { activityAt: new Date(now - 900000) } })
    assert.equal(await sessionFromToken(recovered.token), null)
    await db.authSession.update({ where: { id: session }, data: { activityAt: new Date(now), createdAt: new Date(now - 28800000) } })
    assert.equal(await sessionFromToken(recovered.token), null)
    const reset = randomUUID()
    const resetToken = deriveAccountToken(reset, 'RESET')
    await db.accountAction.create({ data: { id: reset, userId: id, email, kind: 'RESET', digest: digestAction(resetToken), expiresAt: new Date(now + 60000) } })
    await resetAccountPassword(resetToken, randomUUID())
    await assert.rejects(finish(old.challenge, next()))
    const after = await begin(id, 1)
    assert.equal(after.mode, 'login')
    const final = await finish(after.challenge, next())
    const owners = []
    for (const suffix of ['a','b']) {
      const account = await db.user.create({ data: { email: suffix+'@example.test', role: 'ADMIN', passwordHash,
        fullName: 'Operator', staff: { create: { role: 'OWNER' } } } })
      const setup = await begin(account.id, 0, await grantEnrollment(account.id))
      const factor = new TOTP({ secret: setup.manual })
      const signed = await finish(setup.challenge, factor.generate({ timestamp: now-30000 }))
      const sessionId = (await sessionFromToken(signed.token)).id
      await elevate(account.id, sessionId, factor.generate({ timestamp: now }), 'staff')
      owners.push({ id: account.id, sessionId })
    }
    await unique(owners.map((owner, index) => contender('manage', owner.id, owner.sessionId, owners[1-index].id,
      { kind: 'staff', role: 'OWNER', active: false })))
    assert.equal(await db.staffAccess.count({ where: { userId: { in: owners.map(o => o.id) }, active: true } }), 1)
    const bad = await begin(id, 1)
    for (let i = 0; i < 4; i++) await assert.rejects(finish(bad.challenge, 'invalid'))
    const restarted = await contender('begin', id, 1)
    await assert.rejects(contender('finish', restarted.challenge, 'invalid'), /Expected denial/)
    await assert.rejects(contender('begin', id, 1), /Expected denial/)
    await assert.rejects(begin(id, 1))
    await db.$executeRawUnsafe('ALTER TABLE "AccessEvent" RENAME TO unavailable_audit')
    assert.equal((await call(clinical, final.token)).status, 500)
    const active = replacementUser.id
    const state = await db.staffAccess.findUnique({ where: { userId: active } })
    await assert.rejects(grantEnrollment(replacementUser.id))
    const unchanged = await db.staffAccess.findUnique({ where: { userId: active } })
    assert.ok(JSON.stringify(unchanged) === JSON.stringify(state))
  } finally {
    Date.now = real
    server.close()
    await db.$disconnect()
  }
}
