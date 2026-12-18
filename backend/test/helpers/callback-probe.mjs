import { staffFetch } from './staff-client.mjs'
import assert from 'node:assert/strict'
import { writeSync } from 'node:fs'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { createCallbackNotifications } from '../../../server/callback-notifications.mjs'

if (process.env.H2_ADDRESS) await run()

async function run() {
  const { H2_MARKER: marker, H2_ADDRESS: address, CORS_ORIGINS: origin } = process.env
  const target = new URL(process.env.DATABASE_URL)
  assert.ok(process.env.NODE_ENV === 'test' && marker && /^127\.0\.0\.1:\d+$/.test(address))
  assert.ok(target.host === address && target.port !== '5432' && target.pathname === '/h2_probe' && !target.search)
  const localFetch = globalThis.fetch
  let blocked = 0
  globalThis.fetch = async () => { blocked++; throw Error('Non-mock transport forbidden') }
  const { app } = await import('../../dist/app.js')
  const { prisma: db } = await import('../../dist/config/database.js')
  const { hashPassword } = await import('../../dist/services/auth.js')
  const { createCallback } = await import('../../dist/services/callbacks.js')
  const { createCallbackWorker } = await import('../../dist/services/callback-notifications.js')
  const { callbackBinding, callbackMaxAgeMs, sendCallback } = await import('../../dist/services/notification-senders.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  const input = { name: marker, email: 'request-' + marker + '@example.test', phone: '+12025550110' }
  const destination = 'clinic-' + marker + '@example.test'
  const from = process.env.H2_FROM ?? new Date(Date.now() - 3600000).toISOString()
  const credentials = {
    RESEND_API_KEY: 're_' + marker, VIVADERMA_EMAIL_FROM: 'from@example.test', VIVADERMA_CALLBACK_EMAIL: destination,
    TWILIO_ACCOUNT_SID: 'AC' + marker, TWILIO_AUTH_TOKEN: marker, TWILIO_SMS_FROM: '+12025550111',
    VIVADERMA_CALLBACK_PHONE: '+1 202 555 0112', ACCOUNT_EMAIL_APPROVED: 'true', SMS_EXTERNAL_APPROVED: 'true',
  }
  const email = { ...credentials, CALLBACK_EMAIL_APPROVED: 'true', CALLBACK_EMAIL_ACTIVE_FROM: from,
    CALLBACK_EMAIL_APPROVED_RECIPIENT: destination.replace('example.test', 'EXAMPLE.TEST') }
  const sms = { ...credentials, CALLBACK_SMS_APPROVED: 'true', CALLBACK_SMS_ACTIVE_FROM: from,
    CALLBACK_SMS_APPROVED_RECIPIENT: '+12025550112' }
  const both = { ...email, ...sms }
  const jobs = db.callbackNotification
  const row = (id, channel = 'email') => jobs.findUniqueOrThrow({ where: { requestId_channel: { requestId: id, channel } } })
  const state = async (id, channel) => (await row(id, channel)).deliveryState
  const due = id => jobs.updateMany({ where: { requestId: id }, data: { nextAttemptAt: new Date(0) } })
  const queue = async env => (await createCallback(input, env)).id
  const calls = []
  let outcome = 202
  const fake = async (url, options) => {
    calls.push({ url, ...options })
    if (outcome === 'throw') throw Object.assign(new Error(marker), { response: input })
    return new Response(marker, { status: outcome })
  }
  const tick = (env, transport = fake) => createCallbackWorker(env, transport).processPending()
  // Each child owns a separate Prisma pool. No real transport is available.
  const phase = process.env.H2_PHASE
  if (phase) {
    const start = once(process, 'message')
    process.send('ready')
    await start
    let checks = 0
    await tick({ ...email, get CALLBACK_EMAIL_APPROVED() {
      if (++checks === 2 && phase === 'before') process.exit(71)
      return 'true'
    } }, async () => {
      if (phase === 'during') process.exit(72)
      if (phase === 'accepted') return { status: 202, body: { cancel() { process.exit(73) } } }
      calls.push(1)
      return new Response(null, { status: 202 })
    })
    assert.equal(blocked, 0)
    await db.$disconnect()
    process.exit(10 + calls.length)
  }
  async function workers(phase, count) {
    const children = Array.from({ length: count }, () => fork(new URL(import.meta.url), [], {
      env: { ...process.env, H2_PHASE: phase, H2_FROM: from }, timeout: 15000,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    }))
    const exits = children.map(child => once(child, 'exit').then(([code]) => code))
    try {
      await Promise.all(children.map(child => Promise.race([
        once(child, 'message'), once(child, 'exit').then(() => assert.fail('Worker startup failed')),
      ])))
      children.forEach(child => child.send('start'))
      return await Promise.all(exits)
    } finally {
      children.forEach(child => { if (child.exitCode === null) child.kill() })
    }
  }
  const post = (path, body) => localFetch(base + path, { method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body) })
  try {
    const submitted = await post('/callbacks', { ...input, to: input.email, CALLBACK_EMAIL_APPROVED: 'true' })
    assert.equal(submitted.status, 201)
    const publicResult = await submitted.json()
    assert.deepEqual(Object.keys(publicResult), ['id'])
    const original = await jobs.findMany({ where: { requestId: publicResult.id } })
    assert.equal(original.length, 2)
    assert.ok(original.every(j => j.deliveryState === 'QUARANTINED' && !j.policyHash))
    const admin = { email: 'admin-' + marker + '@example.test', password: marker }
    await db.user.create({ data: { email: admin.email, role: 'ADMIN', fullName: 'Synthetic Admin', passwordHash: await hashPassword(marker) } })
    const login = await staffFetch(base + '/auth/login', { method: 'POST',
      headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(admin) }, localFetch)
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const list = await (await localFetch(base + '/admin/callbacks', { headers: { cookie } })).json()
    assert.equal(list.items[0].id, publicResult.id)
    assert.ok(!JSON.stringify(list).includes(destination) && !('notifications' in list.items[0]))
    const update = await localFetch(base + '/admin/callbacks/' + publicResult.id + '/status', {
      method: 'PATCH', headers: { origin, cookie, 'content-type': 'application/json' }, body: '{"status":"IN_PROGRESS"}',
    })
    assert.equal(update.status, 204)
    assert.equal(await state(publicResult.id), 'QUARANTINED')
    console.log('checked public submission and admin management')

    const disabled = await queue(credentials)
    await tick(credentials)
    for (const override of [
      { CALLBACK_EMAIL_APPROVED: 'TRUE' }, { CALLBACK_EMAIL_APPROVED_RECIPIENT: undefined },
      { CALLBACK_EMAIL_ACTIVE_FROM: 'invalid' }, { CALLBACK_EMAIL_ACTIVE_FROM: new Date(Date.now() + 60000).toISOString() },
      { VIVADERMA_CALLBACK_EMAIL: input.email }, { VIVADERMA_CALLBACK_EMAIL: 'malformed' }, { RESEND_API_KEY: '' },
      { VIVADERMA_EMAIL_FROM: 'bad\r\nheader@example.test' },
    ]) assert.equal(callbackBinding('email', { ...email, ...override }), null)
    for (const override of [
      { CALLBACK_SMS_APPROVED: '1' }, { CALLBACK_SMS_ACTIVE_FROM: undefined }, { TWILIO_AUTH_TOKEN: 'invalid' },
      { VIVADERMA_CALLBACK_PHONE: input.phone }, { VIVADERMA_CALLBACK_PHONE: '+123' },
      { CALLBACK_SMS_APPROVED_RECIPIENT: '2025550112' }, { TWILIO_SMS_FROM: '+12025550112' },
    ]) assert.equal(callbackBinding('sms', { ...sms, ...override }), null)
    await tick(both)
    assert.equal(await state(disabled), 'QUARANTINED')
    // Exercise the same checks against deliberately contaminated recordings.
    const checkCount = (recording, expected) => assert.equal(recording.length, expected)
    checkCount(calls, 0)
    assert.throws(() => checkCount([...calls, { unauthorized: true }], 0), assert.AssertionError)
    console.log('checked credentials approvals destinations and activation')

    const e = await queue(email)
    await tick(email)
    assert.equal(await state(e), 'ACCEPTED')
    assert.equal(await state(e, 'sms'), 'QUARANTINED')
    const m = await queue(sms)
    await tick(sms)
    assert.equal(await state(m, 'sms'), 'ACCEPTED')
    assert.equal(await state(m), 'QUARANTINED')
    checkCount(calls, 2)
    assert.throws(() => checkCount([...calls, calls[0]], 2), assert.AssertionError)
    const text = 'A new callback request is available. Sign in to the Viva Derma admin portal to review it.'
    assert.deepEqual(JSON.parse(calls[0].body), { from: credentials.VIVADERMA_EMAIL_FROM, to: [destination],
      subject: 'New callback request', text })
    assert.deepEqual(Object.fromEntries(calls[1].body), { From: credentials.TWILIO_SMS_FROM, To: '+12025550112', Body: text })
    assert.ok(calls.every(call => call.redirect === 'error'))
    assert.ok(!calls[0].headers['Idempotency-Key'].includes(e))
    console.log('checked independent channels and minimal content')

    calls.length = 0
    const redirected = await queue(email)
    await tick({ ...email, VIVADERMA_CALLBACK_EMAIL: input.email, CALLBACK_EMAIL_APPROVED_RECIPIENT: input.email })
    assert.equal(await state(redirected), 'QUARANTINED')
    const stale = await queue(both)
    await db.customerRequest.update({ where: { id: stale }, data: { createdAt: new Date(Date.now() - callbackMaxAgeMs - 1) } })
    await tick(both)
    assert.equal(await state(stale), 'QUARANTINED')
    assert.equal(await state(stale, 'sms'), 'QUARANTINED')
    const historical = await db.customerRequest.create({ data: { ...input, kind: 'callback', callbackStatus: 'PENDING',
      notifications: { create: { channel: 'email' } } } })
    await tick(both)
    assert.equal(await state(historical.id), 'QUARANTINED')
    const claimed = { ...await row(redirected), createdAt: new Date(), leaseUntil: new Date(Date.now() + 60000) }
    const clock = Date.now
    const instant = clock()
    Date.now = () => instant
    try {
      const cutoff = instant - callbackMaxAgeMs
      const activation = { ...email, CALLBACK_EMAIL_ACTIVE_FROM: new Date(cutoff + 1).toISOString() }
      const bound = { ...claimed, policyHash: callbackBinding('email', activation), createdAt: new Date(cutoff + 1) }
      const observed = []
      const record = () => observed.push(1)
      sendCallback(bound, activation, record)
      assert.equal(observed.length, 1)
      sendCallback({ ...claimed, createdAt: new Date(cutoff) }, email, record)
      sendCallback({ ...claimed, leaseUntil: new Date(instant) }, email, record)
      sendCallback({ ...claimed, createdAt: new Date(instant + 1) }, email, record)
      assert.equal(observed.length, 1)
      for (const invalid of ['2025-01-01T00:00:00+01:00', '2025-01-01T00:00:00', '2025-01-01T00:00:00.0001Z']) {
        assert.equal(callbackBinding('email', { ...email, CALLBACK_EMAIL_ACTIVE_FROM: invalid }), null)
      }
    } finally { Date.now = clock }
    assert.equal(sendCallback(claimed, credentials, fake), undefined)
    assert.equal(sendCallback({ ...claimed, createdAt: new Date(0) }, email, fake), undefined)
    assert.equal(calls.length, 0)
    const fresh = { ...email, CALLBACK_EMAIL_ACTIVE_FROM: new Date(Date.now() - 30000).toISOString() }
    const tooEarly = await queue(fresh)
    await db.customerRequest.update({ where: { id: tooEarly }, data: { createdAt: new Date(Date.now() - 60000) } })
    await tick(fresh)
    assert.equal(await state(tooEarly), 'QUARANTINED')
    const swapped = await queue(email)
    // Permit the claim, then revoke approval at the transport boundary.
    let reads = 0
    await tick({ ...email, get CALLBACK_EMAIL_APPROVED() { return ++reads === 1 ? 'true' : 'false' } })
    assert.equal((await row(swapped)).attempts, 1)
    assert.equal(await state(swapped), 'QUARANTINED')
    assert.equal(calls.length, 0)
    console.log('checked backlog stale requests and boundary checks')

    const parallel = await queue(email)
    const codes = await workers('parallel', 3)
    assert.deepEqual(codes.sort(), [10, 10, 11])
    assert.equal(await state(parallel), 'ACCEPTED')
    for (const [phase, code] of [['before', 71], ['during', 72], ['accepted', 73]]) {
      const interrupted = await queue(email)
      assert.deepEqual(await workers(phase, 1), [code])
      assert.equal(await state(interrupted), 'SENDING')
      await due(interrupted)
      await tick(email)
      await tick(email)
      assert.equal(await state(interrupted), 'AMBIGUOUS')
      assert.equal((await row(interrupted)).attempts, 1)
    }
    assert.equal(calls.length, 0)
    const concurrent = await queue(both)
    await Promise.all(Array.from({ length: 6 }, () => tick(both)))
    await tick(both)
    assert.equal(calls.length, 2)
    for (const channel of ['sms', 'email']) assert.equal((await row(concurrent, channel)).attempts, 1)
    const crash = await queue(sms)
    await jobs.updateMany({ where: { requestId: crash, channel: 'sms' },
      data: { deliveryState: 'SENDING', attempts: 1, nextAttemptAt: new Date(0) } })
    await tick(sms)
    assert.equal(await state(crash, 'sms'), 'AMBIGUOUS')
    assert.equal(calls.length, 2)
    console.log('checked concurrency duplicate prevention and crash recovery')

    calls.length = 0
    outcome = 429
    const retry = await queue(email)
    await tick(email)
    assert.equal(await state(retry), 'PENDING')
    await tick(email)
    assert.equal(calls.length, 1)
    await due(retry)
    outcome = 202
    await tick(email)
    assert.equal(await state(retry), 'ACCEPTED')
    assert.equal(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key'])
    outcome = 429
    const revoked = await queue(sms)
    await tick(sms)
    await tick(credentials)
    await due(revoked)
    await tick(sms)
    assert.equal(await state(revoked, 'sms'), 'QUARANTINED')
    assert.equal(calls.length, 3)
    const changed = await queue(email)
    await tick(email)
    await due(changed)
    await tick({ ...email, VIVADERMA_CALLBACK_EMAIL: input.email, CALLBACK_EMAIL_APPROVED_RECIPIENT: input.email })
    await tick(email)
    assert.equal(await state(changed), 'QUARANTINED')
    const expired = await queue(email)
    await tick(email)
    await due(expired)
    await db.customerRequest.update({ where: { id: expired }, data: { createdAt: new Date(0) } })
    await tick(email)
    assert.equal(await state(expired), 'QUARANTINED')
    assert.equal(calls.length, 5)
    const nearExpiry = await queue(email)
    await db.customerRequest.update({ where: { id: nearExpiry }, data: { createdAt: new Date(Date.now() - callbackMaxAgeMs + 20000) } })
    await tick(email)
    assert.equal(await state(nearExpiry), 'QUARANTINED')
    assert.equal((await row(nearExpiry)).attempts, 1)
    const timeout = await queue(email)
    await tick(email, async (_, options) => {
      assert.ok(options.signal instanceof AbortSignal)
      throw new DOMException(marker, 'TimeoutError')
    })
    assert.equal(await state(timeout), 'AMBIGUOUS')
    const exhausted = await queue(email)
    for (let n = 0; n < 7; n++) { await due(exhausted); await tick(email) }
    assert.equal((await row(exhausted)).attempts, 6)
    assert.equal(await state(exhausted), 'FAILED')
    for (outcome of [400, 403, 408, 409, 503, 'throw']) {
      const id = await queue(sms)
      await tick(sms)
      await due(id)
      await tick(sms)
      assert.equal((await row(id, 'sms')).attempts, 1)
      assert.equal(await state(id, 'sms'), [400, 403].includes(outcome) ? 'FAILED' : 'AMBIGUOUS')
    }
    console.log('checked bounded retries revocation rejection and ambiguous outcomes')

    const legacy = new DatabaseSync(':memory:')
    legacy.exec('CREATE TABLE requests(id TEXT PRIMARY KEY,kind TEXT,name TEXT,email TEXT,phone TEXT)')
    const before = calls.length
    const worker = createCallbackNotifications(legacy, both, fake)
    legacy.prepare("INSERT INTO requests VALUES (?,'callback',?,?,?)").run(marker, marker, input.email, input.phone)
    worker.start()
    await worker.processPending()
    assert.equal(calls.length, before)
    assert.equal(legacy.prepare('SELECT count(*) AS n FROM callback_notifications').get().n, 2)
    legacy.close()
    assert.equal(blocked, 0)
    // Private pipe to the parent, separate from the captured application streams.
    const rows = await jobs.findMany({ select: { requestId: true, deliveryKey: true, policyHash: true } })
    writeSync(3, JSON.stringify(rows.flatMap(row => [row.requestId, row.deliveryKey, row.policyHash]).filter(Boolean)))
    console.log('checked legacy isolation')
  } finally {
    server.close()
    await db.$disconnect()
    globalThis.fetch = localFetch
  }
}
