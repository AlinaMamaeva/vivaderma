// Test-only client. Exercise the actual HTTP challenge and step-up endpoints.
import { randomBytes } from 'node:crypto'
import { TOTP } from 'otpauth'
import assert from 'node:assert/strict'
process.env.ADMIN_MFA_KEY = randomBytes(32).toString('hex')
const steps = new Map()
const secrets = new Map()
export async function staffFetch(url, options = {}, transport = fetch) {
  const endpoint = new URL(url)
  const base = endpoint.origin + '/api/auth/staff/'
  const headers = new Headers(options.headers)
  const post = (path, cookie, body) => transport(base + path, { method: 'POST',
    headers: { origin: headers.get('origin'), cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (endpoint.pathname === '/api/auth/login' && options.body) {
    const input = JSON.parse(options.body)
    const dbUrl = new URL(process.env.DATABASE_URL)
    assert.ok(dbUrl.hostname === '127.0.0.1' && dbUrl.port && dbUrl.port !== '5432' &&
      (process.env.AUTH_TEST_DATABASE_URL === dbUrl.href || (dbUrl.pathname === '/h2_probe' && dbUrl.host === process.env.H2_ADDRESS)))
    const { prisma } = await import('../../dist/config/database.js')
    const user = input.email && await prisma.user.findUnique({ where: { email: input.email }, select: { id: true, role: true } })
    if (user?.role === 'ADMIN') {
      const { grantEnrollment } = await import('../../dist/services/staff.js')
      await prisma.staffAccess.create({ data: { userId: user.id, role: 'OWNER' } })
      const enrollment = await grantEnrollment(user.id)
      const start = await transport(url, { ...options, body: JSON.stringify({ ...input, enrollment }) })
      assert.equal(start.status, 202)
      const otp = new TOTP({ secret: (await start.json()).manual })
      const challenge = start.headers.get('set-cookie').split(';')[0]
      // Avoid crossing the previous-step tolerance while the request is in flight.
      if (Date.now() % 30000 > 28000) await new Promise(resolve => setTimeout(resolve, 2100))
      const answer = await post('verify', challenge, { code: otp.generate({ timestamp: Date.now()-30000 }) })
      assert.equal(answer.status, 200)
      secrets.set(answer.headers.get('set-cookie').split(';')[0], otp)
      return answer
    }
  }
  const response = await transport(url, options)
  const cookie = headers.get('cookie')
  if (response.status !== 403 || !secrets.has(cookie)) return response
  const reason = (await response.clone().json().catch(() => null))?.error?.code
  if (!reason?.startsWith('STEP_')) return response
  const key = cookie + reason
  if (!steps.has(key)) steps.set(key, post('step', cookie, { scope: reason.slice(5), code: secrets.get(cookie).generate() }))
  const answer = await steps.get(key)
  assert.equal(answer.status, 204)
  return transport(url, options)
}
