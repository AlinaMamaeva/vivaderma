import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { configureMockAccountEmail, fixtureFetch } from './helpers/registration-client.mjs'

test('Release 8: local settlement, ownership and refunds', async () => {
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(db.pathname, '/functional_release8')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.href, process.env.DATABASE_URL)
  const origin = 'https://localhost:5173'
  const secret = () => randomBytes(32).toString('hex')
  configureMockAccountEmail(origin)
  Object.assign(process.env, {
    RELEASE_7_LOCAL: 'true', RELEASE_8_LOCAL: 'true', PRODUCT_IMAGE_DIR: resolve('data/release7-products'), SMS_ENABLED: 'true', SMS_PROVIDER: 'mock', SMS_WEBSITE_URL: origin, PATIENT_PHOTO_DIR: resolve('data/release8-private'), AUTH_JWT_SECRET: secret(), RATE_LIMIT_SECRET: secret(),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin, PRIVATE_PHOTO_WRITES: 'integrity-v1',
  })
  const config = new URL('../dist/config/environment.js', import.meta.url).href
  for (const override of [{ STRIPE_SECRET_KEY: 'sk_test_fictional' }, { PRODUCT_IMAGE_DIR: '/other' },
    { NODE_ENV: 'production' }, { RELEASE_5_LOCAL: 'true' }, { SMS_PROVIDER: 'twilio' },
    { SMS_EXTERNAL_APPROVED: 'true' }, { RELEASE_3_LOCAL: 'true' }, { STAFF_PORTAL_ONLY: 'true' },
    { STRIPE_PAYMENTS_ENABLED: 'true' }, { ACCOUNT_EMAIL_PROVIDER: 'resend' },
    { BACKEND_HOST: '0.0.0.0' }, { PRIVATE_PHOTO_WRITES: 'paused' },
    { PATIENT_PHOTO_DIR: '/other' }, { RELEASE_4_LOCAL: 'true' }]) {
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(' + JSON.stringify(config) + ')'],
      { env: { ...process.env, ...override }, stdio: 'ignore' })
    assert.equal(probe.status, 1)
  }
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { closeRateLimits } = await import('../dist/middleware/rate-limit.js')
  await mkdir(process.env.PATIENT_PHOTO_DIR, { mode: 0o700, recursive: true })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  const password = secret()
  async function call(path, actor, method = 'GET', data, source = origin) {
    return fixtureFetch(base + path, { method, headers: { origin: source, 'content-type': 'application/json',
      ...(actor && { cookie: actor.cookie, 'x-private-identity': actor.id }) }, body: JSON.stringify(data) })
  }
  async function session(email, admin = false) {
    const fullName = admin ? 'Jordan Example' : email.startsWith('casey') ? 'Casey Example' : 'Taylor Example'
    if (admin) await prisma.user.create({ data: { fullName, email, role: 'ADMIN', passwordHash: await hashPassword(password) } })
    const r = await call(admin ? '/auth/login' : '/auth/register', null, 'POST',
      admin ? { email, password } : { fullName, email, password })
    assert.equal(r.status, admin ? 200 : 201)
    const header = r.headers.get('set-cookie')
    assert.ok(['__Host-', 'HttpOnly', 'SameSite=Lax', 'Secure'].every(flag => header.includes(flag)))
    const { user } = await r.json()
    return { id: user.id, cookie: header.split(';')[0] }
  }
  async function check(path, actor, status = 200, data, method = data ? 'POST' : 'GET') {
    const response = await call(path, actor, method, data)
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status)
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : null
  }
  try {
    assert.deepEqual(await check('/site-mode'), { publicOnly: false, bookingPreview: true, clinicalPreview: true, photoPreview: true, messagingPreview: true, shopPreview: true, paymentPreview: true })
    const patient = await session('casey@example.test')
    const staff = await session('staff@example.test', true)
    const category = await check('/admin/shop/categories', staff, 201, { name: 'Example skincare' })
    const draft = {
      name: 'Sample Cleanser', sku: 'DEMO-01', slug: 'sample-cleanser', brand: 'Example Lab',
      categoryId: category.id, summary: 'Fictional sample', description: 'For local review only.', usage: '', precautions: '', ingredients: '', size: '50 ml',
      priceCents: 1350, comparisonCents: null, stock: 8, lowStockThreshold: 3, featured: false, status: 'ACTIVE', displayOrder: 0,
    }
    const product = await check('/admin/shop/products', staff, 201, draft)
    const address = { street: '3 Fictional Pickup', apartment: '', city: 'Example Town', state: 'NY', zip: '10001' }
    await check('/admin/settings/shipping', staff, 200, {
      shippingEnabled: true, pickupEnabled: true, flatRateCents: 400, freeThresholdCents: null,
      regions: ['NY'], pickupAddress: address, pickupInstructions: 'Synthetic desk',
    }, 'PUT')
    const guest = { cookie: (await call('/cart')).headers.get('set-cookie').split(';')[0], id: 'guest' }
    for (const actor of [guest, patient]) {
      await check('/cart/items', actor, 200, { productId: product.id, quantity: 1 })
      const shipping = actor === guest
      const checkout = { fullName: 'Casey Example', email: 'casey@example.test', phone: '2125550101',
        instructions: '', method: shipping ? 'SHIPPING' : 'PICKUP', address: shipping ? address : null }
      const quote = await check('/checkout/review', actor, 200, checkout)
      assert.equal(quote.totalCents, shipping ? 1881 : 1451)
      const body = { checkout, reviewed: quote.reviewed, idempotencyKey: randomUUID() }
      const paid = await check('/stripe/sessions', actor, 201, body)
      assert.equal(paid.url, null)
      const path = '/stripe/orders/' + paid.id
      assert.equal((await check(path, actor)).order.paymentStatus, 'PAID')
      await check(path, shipping ? patient : guest, 404)
      const refund = '/admin/orders/' + paid.id + '/refunds'
      await check(refund, patient, 403, {})
      for (const cents of [100, quote.totalCents - 100]) {
        await check(refund, staff, 202, { cents, reason: 'Synthetic adjustment', requestKey: randomUUID() })
      }
      assert.equal((await check(path, actor)).order.paymentStatus, 'REFUNDED')
    }
    const { maintainPayments } = await import('../dist/services/payment-maintenance.js')
    assert.equal((await maintainPayments()).failures, 0)
    assert.equal(await prisma.refund.count({ where: { stripeReversalId: null } }), 0)
    await check('/stripe/webhook', null, 404, {})
    await check('/checkout/orders', guest, 404, {})
  } finally {
    server.closeAllConnections()
    server.close()
    await closeRateLimits()
    await prisma.$disconnect()
  }
})
