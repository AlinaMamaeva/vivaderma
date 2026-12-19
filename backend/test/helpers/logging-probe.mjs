// Executed in a child process so the parent can inspect both output streams,
// including Express/Prisma defaults, without replacing console or warning hooks.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import express from 'express'
import pg from 'pg'
import { configureMockAccountEmail, registerFixture } from './registration-client.mjs'
// Node's default test discovery can load helpers directly. Such a load must
// never initialize the app, dotenv or Prisma.
if (process.send && process.env.H1_PORT) await runProbe()

async function runProbe() {
  // Validate the parent-controlled target before loading dotenv or a database client.
  const { CANARY: marker, PHONE: phone, CORS_ORIGINS: origin, H1_PORT: port } = process.env
  assert.ok(process.send && marker && phone && port && /^\d+$/.test(port) && port !== '5432')
  const target = new URL(process.env.DATABASE_URL)
  assert.ok(target.protocol === 'postgresql:' && target.host === '127.0.0.1:' + port &&
    target.pathname === '/h1_probe' && !target.search && !target.hash && target.password.length === 48)
  configureMockAccountEmail(origin)
  const { app } = await import('../../dist/app.js')
  const { prisma } = await import('../../dist/config/database.js')
  const { requestCorrelation, diagnostic } = await import('../../dist/logging.js')
  const { handleError } = await import('../../dist/middleware/errors.js')
  const { createCallback } = await import('../../dist/services/callbacks.js')
  const { createCallbackWorker } = await import('../../dist/services/callback-notifications.js')

  const email = marker + '@example.test'
  const patient = { fullName: 'Fictional Patient', email, password: 'password-' + marker }
  const secrets = {
    ...patient, phone, medicalNotes: 'notes-' + marker, patientMessage: 'message-' + marker,
    address: 'address-' + marker, payment: 'payment-' + marker, token: 'token-' + marker,
  }
  const injected = Object.assign(new Error(JSON.stringify(secrets)), {
    name: 'provider-' + marker, code: marker, cause: secrets, response: { data: secrets },
  })
  const outer = express()
  outer.use(requestCorrelation)
  outer.get('/unexpected', () => { throw injected })
  outer.get('/getter', () => { throw Object.defineProperty(new Error(), 'status', { get() { throw injected } }) })
  outer.get('/partial', (_req, res) => { res.write('partial'); throw injected })
  outer.get('/constraint', async () => {
    const requestId = randomUUID()
    process.send({ protectedValue: requestId })
    await prisma.callbackNotification.create({ data: { requestId, channel: 'sms' } })
  })
  // Registration no longer probes the unique email constraint. Exercise the
  // actual driver uniqueness error independently in this disposable fixture.
  outer.get('/unique-constraint', async () => {
    const existing = await prisma.user.findUniqueOrThrow({ where: { email } })
    await prisma.user.create({ data: { fullName: patient.fullName, email, passwordHash: existing.passwordHash, role: 'PATIENT' } })
  })
  outer.use(handleError)
  outer.use(app)
  const server = outer.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const clientId = randomUUID()
  process.send({ protectedValue: clientId })
  const headers = { origin, 'Content-Type': 'application/json', 'X-Request-ID': clientId, 'X-Correlation-ID': clientId,
    authorization: 'Bearer ' + marker, cookie: 'session=' + marker }
  async function exercise(path, status, code, body) {
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body })
    assert.equal(response.status, status)
    if (code) {
      const id = response.headers.get('x-request-id')
      assert.ok(id !== clientId && /^[0-9a-f-]{36}$/.test(id))
      const payload = await response.text()
      assert.ok(!payload.includes(marker) && !payload.includes(phone))
      assert.equal(JSON.parse(payload).error.code, code)
      // Test-only correlation check, not an application log.
      process.send({ code, id: response.headers.get('x-request-id') })
    } else {
      process.send({ protectedValue: response.headers.get('set-cookie').split(';')[0].split('=')[1] })
      await response.body.cancel()
    }
  }
  try {
    const registered = await registerFixture(base + '/api/auth/register', { method:'POST', headers, body:JSON.stringify(patient) })
    assert.equal(registered.status, 201)
    process.send({protectedValue:registered.headers.get('set-cookie').split(';')[0].split('=')[1]})
    await registered.arrayBuffer()
    const existing = await fetch(base+'/api/auth/register', {method:'POST',headers,body:JSON.stringify({email})})
    const unused = await fetch(base+'/api/auth/register', {method:'POST',headers,body:JSON.stringify({email:'unused-'+email})})
    assert.equal(existing.status,202)
    assert.equal(unused.status,202)
    assert.equal(existing.headers.has('set-cookie'),false)
    assert.deepEqual(await existing.json(),await unused.json())
    await exercise('/unique-constraint', 500, 'INTERNAL_ERROR')
    await exercise('/api/auth/login', 401, 'INVALID_CREDENTIALS', JSON.stringify({ email, password: marker }))
    await exercise('/api/auth/login', 400, 'INVALID_JSON', JSON.stringify(secrets).slice(0, -1))
    await exercise('/unexpected?secret=' + marker, 500, 'INTERNAL_ERROR')
    await exercise('/getter', 500, 'INTERNAL_ERROR')
    await exercise('/constraint', 500, 'INTERNAL_ERROR')
    await fetch(base + '/partial', { headers }).then(r => r.text()).catch(() => {})
    // Use this child's isolated environment for driver options too.
    const client = new pg.Client({ connectionString: target.href })
    await client.connect()
    try {
      for (const query of ['SELECT $1::integer', 'SELECT $1::uuid']) {
        let sqlstate
        try { await client.query(query, [process.env.CAST_CANARY]) } catch (error) { sqlstate = error.code }
        assert.ok(sqlstate === '22P02')
      }
    } finally { await client.end() }
    const delivery = {
      CALLBACK_EMAIL_APPROVED: 'true', CALLBACK_EMAIL_ACTIVE_FROM: new Date(Date.now() - 60000).toISOString(),
      CALLBACK_EMAIL_APPROVED_RECIPIENT: email, RESEND_API_KEY: 're_' + marker,
      VIVADERMA_EMAIL_FROM: 'sender@example.test', VIVADERMA_CALLBACK_EMAIL: email,
    }
    const job = await createCallback({ name: marker, email, phone }, delivery)
    process.send({ protectedValue: job.id })
    let calls = 0
    const worker = createCallbackWorker(delivery, async () => {
      if (++calls === 1) throw injected
      return new Response(null, { status: 429 })
    })
    await worker.processPending()
    const second = await createCallback({ name: marker, email, phone }, delivery)
    process.send({ protectedValue: second.id })
    await worker.processPending()
    const query = prisma.$queryRaw
    prisma.$queryRaw = async () => { throw injected }
    try { await worker.processPending() } finally { prisma.$queryRaw = query }
    await worker.stop()
    const hostile = { toString: () => 'api', toJSON: () => marker, valueOf: () => { throw injected } }
    diagnostic(hostile, hostile, hostile, { status: hostile, correlationId: clientId })
    diagnostic('api', 'INVALID_JSON', 'warn', { get status() { throw injected } })
    diagnostic('api', marker, 'error', new Proxy({}, { get() { throw injected } }))
    diagnostic('api', marker, 'error', null)
    diagnostic('api', marker, 'error', { correlationId: marker, status: marker, channel: marker, attempt: marker, ...secrets })
  } finally {
    server.close()
    await prisma.$disconnect()
  }
}
