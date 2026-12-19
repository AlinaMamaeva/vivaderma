// Test-only fixture client: all valid fictional signups use public request,
// asynchronous mock intake, token verification and the completion endpoint.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { staffFetch } from './staff-client.mjs'

function disposableDatabase() {
  const url = new URL(process.env.DATABASE_URL)
  assert.ok(url.hostname === '127.0.0.1' && url.port && url.port !== '5432')
  assert.ok(process.env.DATABASE_URL === process.env.AUTH_TEST_DATABASE_URL ||
    (url.pathname === '/h1_probe' && url.port === process.env.H1_PORT))
}
export function configureMockAccountEmail(origin) {
  disposableDatabase()
  Object.assign(process.env, {
    NODE_ENV: 'test', ACCOUNT_EMAIL_PROVIDER: 'mock', ACCOUNT_EMAIL_APPROVED: 'false',
    ACCOUNT_EMAIL_ORIGIN: origin,
    ACCOUNT_EMAIL_SECRET: process.env.ACCOUNT_EMAIL_SECRET || randomBytes(32).toString('hex'),
  })
}
export async function registerFixture(url, options, transport = fetch) {
  disposableDatabase()
  assert.equal(process.env.ACCOUNT_EMAIL_PROVIDER, 'mock')
  const endpoint = new URL(url)
  assert.ok(endpoint.hostname === '127.0.0.1' && endpoint.pathname === '/api/auth/register')
  const { email, fullName, password } = JSON.parse(options.body)
  assert.match(email.toLowerCase(), /@[^@]+\.test$/)
  const send = (suffix, data) => transport(endpoint.href + suffix, { ...options, method: 'POST', body: JSON.stringify(data) })
  const queued = await send('', { email })
  assert.equal(queued.status, 202)
  assert.equal(queued.headers.has('set-cookie'), false)
  await queued.arrayBuffer()
  const { processAccountIntake } = await import('../../dist/services/account-intake.js')
  const { prisma } = await import('../../dist/config/database.js')
  const { deriveAccountToken } = await import('../../dist/services/account-email.js')
  await processAccountIntake()
  const action = await prisma.accountAction.findFirstOrThrow({ where: { kind: 'REGISTER',
    email: email.trim().toLowerCase(), userId: null, state: 'PENDING' }, orderBy: { createdAt: 'desc' } })
  const token = deriveAccountToken(action.id, action.kind, action.email)
  const checked = await send('/verify', { token })
  assert.equal(checked.status, 204)
  return send('/complete', { token, fullName, password })
}

// Functional suites use this fixture transport only for setup of fictional
// patients. Direct registration/security tests use ordinary HTTP calls.
export function fixtureFetch(url, options = {}, transport = fetch) {
  if (new URL(url).pathname === '/api/auth/register') return registerFixture(url, options, transport)
  return staffFetch(url, options, transport)
}
