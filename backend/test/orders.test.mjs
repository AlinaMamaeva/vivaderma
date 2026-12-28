import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { promisify } from 'node:util'

test('checkout, order ownership, reservations, shipping and fulfillment', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    NODE_ENV: 'test', DEV_CHECKOUT_ENABLED: 'true', DEV_TAX_BPS: '750',
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, CORS_ORIGINS: origin,
    AUTH_COOKIE_SECURE: 'true', AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { authorizePaymentOrder, expireReservations } = await import('../dist/services/orders.js')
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

  const tag = randomUUID().slice(0, 8)
  const adminEmail = `orders-admin-${tag}@example.test`
  const customerEmail = `orders-a-${tag}@example.test`
  const otherEmail = `orders-b-${tag}@example.test`
  const guestEmail = `orders-guest-${tag}@example.test`
  const password = randomBytes(20).toString('hex')
  const pickupAddress = { street: '1 Fictional Terrace', apartment: '', city: 'Fictional City', state: 'NY', zip: '10001' }
  const shippingAddress = { street: '2 Imaginary Terrace', apartment: 'Unit B', city: 'Example Town', state: 'NY', zip: '10002' }
  const settingsPath = '/admin/settings/shipping'
  const createPath = '/checkout/orders'
  const reviewPath = '/checkout/review'
  const products = []
  let categoryId
  let adminId
  let previous
  const request = (path, { method = 'GET', data, cookie, token, requestOrigin = origin } = {}) => fixtureFetch(base + path, {
    method,
    headers: { Origin: requestOrigin, ...(data && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }),
      ...(token && { 'X-Order-Access': token }) },
    body: data ? JSON.stringify(data) : undefined,
  })
  async function expect(path, status, options) {
    const response = await request(path, options)
    assert.equal(response.status, status, `${options?.method ?? 'GET'} ${path}: ${response.status === status ? '' : await response.text()}`)
    return response
  }
  const json = async (...args) => (await expect(...args)).json()
  const edit = (cookie, data, method = 'POST') => ({ cookie, data, method })
  const cookie = (response) => response.headers.getSetCookie()[0].split(';')[0]
  const register = async (email) => cookie(await expect('/auth/register', 201, edit(undefined, { fullName: 'Fictional Buyer', email, password })))
  const add = (session, productId, quantity) => expect('/cart/items', 200, edit(session, { productId, quantity }))
  const review = (session, checkout) => json(reviewPath, 200, edit(session, checkout))
  const submit = (session, checkout, reviewed, idempotencyKey = randomUUID()) => edit(session, { checkout, reviewed, idempotencyKey })
  const cart = (session) => json('/cart', 200, { cookie: session })
  const productData = {
    name: 'Fictional Order Cleanser', brand: 'Synthetic Brand', summary: '', description: '', ingredients: '',
    usage: '', precautions: '', size: '', priceCents: 1000, comparisonCents: null,
    stock: 3, lowStockThreshold: 0, status: 'ACTIVE', featured: false, displayOrder: 0,
  }

  try {
    await start()
    ;({ id: adminId } = await prisma.user.create({ data: { fullName: 'Fictional Manager', email: adminEmail, role: 'ADMIN', passwordHash: await hashPassword(password) } }))
    const admin = cookie(await expect('/auth/login', 200, edit(undefined, { email: adminEmail, password })))
    const a = await register(customerEmail)
    const b = await register(otherEmail)
    const guest = cookie(await expect('/cart', 200))
    const pickup = { fullName: 'Fictional Buyer', email: customerEmail, phone: '2125550101', instructions: '', method: 'PICKUP', address: null }
    const ship = { ...pickup, email: guestEmail, method: 'SHIPPING', address: shippingAddress, instructions: 'Fictional delivery instructions' }
    const settings = { shippingEnabled: true, pickupEnabled: true, flatRateCents: 400, freeThresholdCents: 3000,
      regions: ['NY'], pickupAddress, pickupInstructions: 'Fictional pickup desk' }
    previous = await json(settingsPath, 200, { cookie: admin })
    await expect(settingsPath, 401)
    await expect(settingsPath, 403, edit(a, settings, 'PUT'))
    await expect(settingsPath, 400, edit(admin, { ...settings, flatRateCents: null }, 'PUT'))
    await expect(settingsPath, 400, edit(admin, { ...settings, pickupAddress: null }, 'PUT'))
    await expect(settingsPath, 200, edit(admin, settings, 'PUT'))
    assert.deepEqual(await json(settingsPath, 200, { cookie: admin }), settings)
    await expect('/admin/orders', 403, { cookie: a })
    await expect('/orders', 401)

    ;({ id: categoryId } = await prisma.productCategory.create({ data: { name: 'Fictional orders category ' + tag } }))
    const createProduct = async (name, stock) => {
      const data = { ...productData, stock, categoryId, slug: `orders-${name}-${tag}`, sku: `ORDERS-${name.toUpperCase()}-${tag}` }
      const { id } = await json('/admin/shop/products', 201, edit(admin, data))
      products.push(id)
      return { id, data }
    }
    const first = await createProduct('first', 3)
    const race = await createProduct('race', 1)
    await add(guest, first.id, 2)
    await expect(reviewPath, 400, edit(guest, { ...ship, address: { ...shippingAddress, zip: 'INVALID' } }))
    await expect(reviewPath, 400, edit(a, { ...pickup, address: pickupAddress }))
    const invalidRegion = await review(guest, { ...ship, address: { ...shippingAddress, state: 'NJ' } })
    assert.equal(invalidRegion.shippingCents, null)
    assert.equal(invalidRegion.reviewed, null)
    const before = await review(guest, ship)
    assert.equal(before.subtotalCents, 2000)
    assert.equal(before.shippingCents, 400)
    assert.equal(before.taxCents, 180)
    assert.equal(before.totalCents, 2580)
    await expect('/admin/shop/products/' + first.id, 200, edit(admin, { ...first.data, priceCents: 1100 }, 'PUT'))
    await expect(createPath, 409, submit(guest, ship, before.reviewed))
    const current = await review(guest, ship)
    assert.equal(current.items[0].priceChanged, true)
    assert.equal(current.totalCents, 2795)
    const data = submit(guest, ship, current.reviewed)
    const duplicates = await Promise.all([json(createPath, 201, data), json(createPath, 201, data)])
    const order = duplicates[0]
    assert.deepEqual(duplicates[0], duplicates[1])
    assert.match(order.number, /^VD-[0-9A-F]{16}$/)
    assert.equal(order.status, 'PENDING_PAYMENT')
    await expect(createPath, 409, submit(guest, ship, current.reviewed))
    await expect(createPath, 409, submit(guest, { ...ship, instructions: 'Different' }, current.reviewed, data.data.idempotencyKey))
    assert.equal((await cart(guest)).items[0].quantity, 2)
    const warehouse = '/admin/shop/products/' + first.id + '/inventory'
    const inventory = await json(warehouse, 200, { cookie: admin })
    assert.equal(inventory.stock, 3)
    assert.equal(inventory.reserved, 2)
    assert.equal(inventory.available, 1)
    const orderedProduct = '/admin/shop/products/' + first.id
    const blockedReservation = await json(orderedProduct, 409, edit(admin, undefined, 'DELETE'))
    assert.equal(blockedReservation.error.code, 'PRODUCT_DELETE_BLOCKED')
    assert.match(blockedReservation.error.message, /active stock reservation/i)
    await expect(warehouse, 409, edit(admin, { delta: -2, reason: 'Fictional adjustment below reserve' }))

    const guestPath = '/checkout/guest-orders/' + order.id
    await expect(guestPath, 404)
    await expect(guestPath, 404, { token: 'a'.repeat(64) })
    const safe = await json(guestPath, 200, { token: order.guestToken })
    assert.equal(safe.number, order.number)
    assert.equal(safe.email, undefined)
    assert.equal(safe.address, undefined)
    // Existing bearer and cookie-derived recovery are valid before their
    // shared order lifetime, and neither works beyond that lifetime.
    const originalOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { createdAt: true } })
    const guestOwner = { guestToken: guest.split('=')[1] }
    await authorizePaymentOrder(order.id, guestOwner)
    await authorizePaymentOrder(order.id, { guestToken: 'b'.repeat(64) }, order.guestToken)
    try {
      await prisma.order.update({ where: { id: order.id }, data: { createdAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) } })
      await expect(guestPath, 404, { token: order.guestToken })
      await assert.rejects(authorizePaymentOrder(order.id, guestOwner), { status: 404 })
      await assert.rejects(authorizePaymentOrder(order.id, { guestToken: 'b'.repeat(64) }, order.guestToken), { status: 404 })
      assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus, safe.paymentStatus)
    } finally {
      await prisma.order.update({ where: { id: order.id }, data: { createdAt: originalOrder.createdAt } })
    }
    await expect(guestPath, 200, { token: order.guestToken })
    await expect('/orders/' + order.id, 404, { cookie: a })
    const adminOrder = '/admin/orders/' + order.id
    const fulfillment = () => json('/admin/orders?status=FULFILLMENT&search=' + order.number, 200, { cookie: admin })
    assert.equal((await fulfillment()).total, 0)
    const detail = await json(adminOrder, 200, { cookie: admin })
    assert.equal(detail.email, guestEmail)
    assert.equal(detail.address.street, shippingAddress.street)
    assert.equal(detail.items[0].unitPriceCents, 1100)
    assert.equal(detail.items[0].sku, first.data.sku.toUpperCase())
    await expect(adminOrder + '/status', 409, edit(admin, { status: 'SHIPPED', reason: 'Fictional shipping', tracking: 'TEST', carrier: 'Fictional carrier' }, 'PATCH'))
    await expect(adminOrder + '/status', 409, edit(admin, { status: 'COMPLETED', reason: 'Forbidden completion' }, 'PATCH'))
    await expect(adminOrder + '/test-payment', 403, edit(a))
    process.env.NODE_ENV = 'production'
    await expect(adminOrder + '/test-payment', 404, edit(admin))
    await expect(createPath, 503, submit(guest, ship, current.reviewed))
    assert.equal((await review(guest, ship)).taxCents, null)
    process.env.NODE_ENV = 'test'
    await expect('/admin/shop/products/' + first.id, 200, edit(admin, { ...first.data, name: 'Edited fictional name', priceCents: 1700, status: 'ARCHIVED' }, 'PUT'))
    const snapshot = await json(adminOrder, 200, { cookie: admin })
    assert.equal(snapshot.items[0].name, productData.name)
    assert.equal(snapshot.items[0].unitPriceCents, 1100)
    await expect(adminOrder + '/test-payment', 204, edit(admin))
    await expect(adminOrder + '/test-payment', 204, edit(admin))
    assert.equal((await json(warehouse, 200, { cookie: admin })).stock, 1)
    assert.equal((await cart(guest)).count, 0)
    assert.equal((await fulfillment()).total, 1)
    await expect(adminOrder + '/status', 409, edit(admin, { status: 'READY_FOR_PICKUP', reason: 'Wrong fulfillment method' }, 'PATCH'))
    await expect(adminOrder + '/status', 204, edit(admin, { status: 'PROCESSING', reason: 'Fictional fulfillment' }, 'PATCH'))
    await expect(adminOrder + '/status', 400, edit(admin, { status: 'SHIPPED', reason: 'Missing tracking' }, 'PATCH'))
    await expect(adminOrder + '/status', 204, edit(admin, { status: 'SHIPPED', reason: 'Parcel sent', tracking: 'TEST-01', carrier: 'Fictional carrier' }, 'PATCH'))
    await expect(adminOrder + '/status', 204, edit(admin, { status: 'COMPLETED', reason: 'Delivered' }, 'PATCH'))
    const blockedHistory = await json(orderedProduct, 409, edit(admin, undefined, 'DELETE'))
    assert.equal(blockedHistory.error.code, 'PRODUCT_DELETE_BLOCKED')
    assert.match(blockedHistory.error.message, /order.*payment/i)
    await expect(orderedProduct + '/archive', 403, edit(a))
    await expect(orderedProduct + '/archive', 204, edit(admin))
    assert.equal((await json(orderedProduct, 200, { cookie: admin })).status, 'ARCHIVED')
    const completed = await json(adminOrder, 200, { cookie: admin })
    assert.equal(completed.history.length, 5)
    assert.equal(completed.tracking, 'TEST-01')
    assert.ok(completed.history.slice(1).every((entry) => entry.adminId === adminId))
    assert.equal((await fulfillment()).total, 0)
    assert.equal((await json('/admin/orders?search=' + order.number + '&status=COMPLETED&method=SHIPPING&payment=PAID&limit=1', 200, { cookie: admin })).total, 1)

    await add(a, race.id, 1)
    await add(b, race.id, 1)
    const pickupB = { ...pickup, email: otherEmail }
    const [quoteA, quoteB] = await Promise.all([review(a, pickup), review(b, pickupB)])
    assert.equal(quoteA.shippingCents, 0)
    assert.equal(quoteA.taxCents, 75)
    assert.deepEqual(quoteA.pickup, { instructions: 'Pickup details will be provided directly by Viva Derma after your order is placed.' })
    const concurrent = await Promise.all([request(createPath, submit(a, pickup, quoteA.reviewed)), request(createPath, submit(b, pickupB, quoteB.reviewed))])
    assert.deepEqual(concurrent.map(({ status }) => status).sort(), [201, 409])
    const index = concurrent.findIndex(({ status }) => status === 201)
    const won = await concurrent[index].json()
    const [winner, loser] = index ? [b, a] : [a, b]
    const loserDraft = index ? pickup : pickupB
    assert.equal((await json('/orders', 200, { cookie: winner })).total, 1)
    assert.equal((await json('/orders/' + won.id, 200, { cookie: winner })).id, won.id)
    const own = await json('/orders/' + won.id, 200, { cookie: winner })
    assert.equal(own.totalCents, own.subtotalCents + own.shippingCents + own.taxCents)
    assert.ok(Array.isArray(own.items[0].product.images))
    assert.doesNotMatch(JSON.stringify(own), /"(history|adminId|stripeIntentId|stripeSessionId|reason|userId)":/)
    const inGroup = async (cookie, group) => (await json('/orders?group=' + group, 200, { cookie })).items.some(item => item.id === won.id)
    assert.equal(await inGroup(winner, 'active'), true)
    assert.equal(await inGroup(loser, 'active'), false)
    await expect('/orders/' + won.id, 404, { cookie: loser })
    await expect('/checkout/guest-orders/' + won.id, 404, { token: order.guestToken })
    assert.equal((await json('/shop/products/' + race.data.slug, 200)).product.inStock, false)
    await expect('/admin/orders/' + won.id + '/status', 204, edit(admin, { status: 'CANCELLED', reason: 'Fictional cancellation' }, 'PATCH'))
    assert.equal(await inGroup(winner, 'past'), true)
    assert.equal(await inGroup(winner, 'active'), false)
    await expect('/admin/orders/' + won.id + '/status', 409, edit(admin, { status: 'CANCELLED', reason: 'Already cancelled' }, 'PATCH'))
    const held = await json(createPath, 201, submit(loser, loserDraft, (await review(loser, loserDraft)).reviewed))
    const elapsed = new Date(Date.now() - 1000)
    await prisma.$transaction([
      prisma.order.update({ where: { id: held.id }, data: { expiresAt: elapsed } }),
      prisma.inventoryReservation.updateMany({ where: { orderId: held.id }, data: { expiresAt: elapsed } }),
    ])
    assert.equal((await json('/shop/products/' + race.data.slug, 200)).product.inStock, true)
    await stop()
    await prisma.$disconnect()
    await start()
    const [maintenance, late] = await Promise.all([
      promisify(execFile)(process.execPath, [fileURLToPath(new URL('../dist/scripts/expire-orders.js', import.meta.url))], { env: process.env }),
      request('/admin/orders/' + held.id + '/test-payment', edit(admin)),
    ])
    assert.match(maintenance.stdout, /Expired 1 orders/)
    assert.equal(late.status, 409)
    assert.equal(await expireReservations(), 0)
    assert.equal((await json('/orders/' + held.id, 200, { cookie: loser })).status, 'EXPIRED')
    const pickupPaid = await json(createPath, 201, submit(loser, loserDraft, (await review(loser, loserDraft)).reviewed))
    const pickupPath = '/admin/orders/' + pickupPaid.id
    await expect(pickupPath + '/test-payment', 204, edit(admin))
    await expect(pickupPath + '/status', 204, edit(admin, { status: 'PROCESSING', reason: 'Preparing pickup' }, 'PATCH'))
    await expect(pickupPath + '/status', 204, edit(admin, { status: 'READY_FOR_PICKUP', reason: 'Pickup ready' }, 'PATCH'))
    await expect(pickupPath + '/status', 204, edit(admin, { status: 'COMPLETED', reason: 'Pickup collected' }, 'PATCH'))

    // Simulate an imported product with stock and no inventory movement yet.
    const deletable = await createProduct('delete-race', 0)
    await prisma.product.update({ where: { id: deletable.id }, data: { stock: 1 } })
    const racer = cookie(await expect('/cart', 200))
    await add(racer, deletable.id, 1)
    const deletionQuote = await review(racer, ship)
    const [checkout, deletion] = await Promise.all([
      request(createPath, submit(racer, ship, deletionQuote.reviewed)),
      request('/admin/shop/products/' + deletable.id, edit(admin, undefined, 'DELETE')),
    ])
    assert.ok((checkout.status === 201 && deletion.status === 409) || (checkout.status === 409 && deletion.status === 204),
      `Unexpected checkout/delete results: ${checkout.status}/${deletion.status}`)
    assert.equal(await prisma.orderItem.count({ where: { productId: deletable.id } }), checkout.status === 201 ? 1 : 0)

  } finally {
    process.env.NODE_ENV = 'test'
    await stop()
    try {
      const where = { items: { some: { productId: { in: products } } } }
      const ids = (await prisma.order.findMany({ where, select: { id: true } })).map(({ id }) => id)
      for (const table of ['orderStatusHistory', 'inventoryReservation', 'orderAddress', 'orderItem']) {
        await prisma[table].deleteMany({ where: { orderId: { in: ids } } })
      }
      await prisma.order.deleteMany({ where: { id: { in: ids } } })
      await prisma.cartItem.deleteMany({ where: { productId: { in: products } } })
      await prisma.cart.deleteMany({ where: { user: { email: { in: [customerEmail, otherEmail] } } } })
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.inventoryMovement.deleteMany({ where: { productId: { in: products } } })
      await prisma.product.deleteMany({ where: { id: { in: products } } })
      if (categoryId) await prisma.productCategory.delete({ where: { id: categoryId } })
      await prisma.patientProfile.deleteMany({ where: { user: { email: { in: [customerEmail, otherEmail] } } } })
      await prisma.user.deleteMany({ where: { email: { in: [customerEmail, otherEmail, adminEmail] } } })
      if (previous) {
        // A disposable database has no shipping configuration before this suite.
        if (!previous.shippingEnabled && !previous.pickupEnabled && previous.flatRateCents === null) await prisma.shippingSettings.deleteMany()
        else {
          const { Prisma } = await import('../dist/generated/prisma/client.js')
          await prisma.shippingSettings.updateMany({ data: { ...previous, pickupAddress: previous.pickupAddress ?? Prisma.DbNull } })
        }
      }
    } finally {
      await prisma.$disconnect()
    }
  }
})
