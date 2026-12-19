import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('cart ownership, merge, revalidation and audited concurrent inventory', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin,
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`
  const tag = randomUUID().slice(0, 12)
  const adminEmail = `stock-${tag}@example.test`
  const emailA = `customer-a-${tag}@example.test`
  const emailB = `customer-b-${tag}@example.test`
  const password = randomBytes(20).toString('hex')
  const products = []
  const guestDigests = []
  let category
  let adminId
  const productsPath = '/admin/shop/products'

  async function request(path, status, { method = 'GET', body, cookie, requestOrigin = origin, expected } = {}) {
    const res = await fixtureFetch(base + path, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { Origin: requestOrigin, ...(expected ? { 'X-Cart-Identity': expected } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    })
    assert.equal(res.status, status, `${method} ${path}: ${res.status === status ? '' : await res.text()}`)
    return res
  }
  const json = async (...args) => (await request(...args)).json()
  const cookie = (response) => response.headers.getSetCookie()[0].split(';')[0]
  const write = (cookie, body, method = 'POST') => ({ cookie, body, method })
  const register = (email) => request('/auth/register', 201, write(undefined, { fullName: 'Fictional Shopper', email, password }))
  const login = (email, guest) => request('/auth/login', 200, write(guest, { email, password }))
  async function guest() {
    const res = await request('/cart', 200)
    assert.match(res.headers.getSetCookie()[0], /__Host-vivaderma-cart=[a-f0-9]{64};.*HttpOnly;.*Secure;.*SameSite=Lax/i)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const token = cookie(res)
    const { createHash } = await import('node:crypto')
    guestDigests.push(createHash('sha256').update(token.split('=')[1]).digest('hex'))
    return token
  }
  const read = (cookie) => json('/cart', 200, { cookie })
  const add = (owner, productId, quantity, status = 200) => json('/cart/items', status, write(owner, { productId, quantity }))

  try {
    ;({ id: adminId } = await prisma.user.create({ data: {
      fullName: 'Fictional Stock Manager', email: adminEmail, passwordHash: await hashPassword(password), role: 'ADMIN',
    } }))
    const admin = cookie(await login(adminEmail))
    let a = cookie(await register(emailA))
    const b = cookie(await register(emailB))
    category = await json('/admin/shop/categories', 201, write(admin, { name: 'Fictional ' + tag }))
    const draft = {
      name: 'Fictional Cleanser', sku: 'CART-' + tag, slug: 'cart-test-' + tag, brand: 'Fictional Brand',
      categoryId: category.id, summary: '', description: '', usage: '', precautions: '', ingredients: '', size: '',
      priceCents: 1350, comparisonCents: null, stock: 8, lowStockThreshold: 3, featured: false, status: 'ACTIVE', displayOrder: 0,
    }
    const { id } = await json(productsPath, 201, write(admin, draft))
    products.push(id)
    const { id: second } = await json(productsPath, 201, write(admin, {
      ...draft, sku: 'OTHER-' + tag, slug: 'other-test-' + tag, stock: 20, priceCents: 249,
    }))
    products.push(second)
    const productPath = productsPath + '/' + id
    const inventory = productPath + '/inventory'
    const g = await guest()
    const outsider = await guest()
    for (const invalid of [0, -1, 1.5, 100, '2']) await add(g, id, invalid, 400)
    await add(g, id, 9, 409)
    await request('/cart/items', 400, write(g, { productId: id, quantity: 1, unitPriceCents: 1, userId: randomUUID() }))
    await request('/cart/items', 403, { ...write(g, { productId: id, quantity: 1 }), requestOrigin: 'https://other.example.test' })
    await request(inventory, 401)
    await request(inventory, 403, { cookie: a })
    await request(inventory, 403, write(a, { delta: 1, reason: 'Unauthorized' }))
    await request(inventory, 400, write(admin, { delta: 0, reason: 'No change' }))
    await request(inventory, 400, write(admin, { delta: 1, reason: '' }))
    await request(inventory, 409, write(admin, { delta: -9, reason: 'Would make stock negative' }))

    await Promise.all([1, 1, 1].map((quantity) => add(g, id, quantity)))
    let cart = await read(g)
    assert.equal(cart.items.length, 1)
    assert.equal(cart.count, 3)
    assert.equal(cart.subtotalCents, 4050)
    assert.equal(cart.items[0].unitPriceCents, draft.priceCents)
    assert.equal(cart.items[0].stock, undefined)
    assert.equal((await read(outsider)).count, 0)
    await request('/cart/items/' + id, 404, write(outsider, { quantity: 2 }, 'PUT'))
    await request('/cart/items/' + id, 200, write(outsider, undefined, 'DELETE'))
    assert.equal((await read(g)).count, 3)
    const change = await json('/cart/items/' + id, 200, write(g, { quantity: 2 }, 'PUT'))
    assert.equal(change.count, 2)
    assert.equal((await add(g, second, 1)).subtotalCents, 2949)
    await request('/cart/items/' + second, 200, write(g, undefined, 'DELETE'))
    assert.equal((await read(g)).subtotalCents, 2700)
    assert.equal((await json(inventory, 200, { cookie: admin })).stock, 8)

    await add(a, id, 7)
    const merged = await login(emailA, g)
    assert.ok(merged.headers.getSetCookie().some((entry) => entry.startsWith('__Host-vivaderma-cart=;')))
    a = cookie(merged)
    cart = await read(a)
    assert.equal(cart.items.length, 1)
    assert.equal(cart.count, 8)
    assert.equal(cart.mergeAdjusted, true)
    assert.equal((await read(g)).count, 0)
    assert.equal((await read(b)).count, 0)
    const { user: ownerA } = await json('/auth/me', 200, { cookie: a })
    await request('/cart', 409, { cookie: b, expected: ownerA.id })
    await request('/cart/items', 409, { ...write(b, { productId: second, quantity: 1 }), expected: ownerA.id })
    await add(b, second, 2)
    assert.equal((await read(b)).subtotalCents, 498)
    assert.equal((await read(a)).subtotalCents, 10800)
    await request('/auth/logout', 204, write(a))
    assert.equal((await read(a)).count, 0)
    a = cookie(await login(emailA))
    assert.equal((await read(a)).count, 8)

    await request(productPath, 200, write(admin, { ...draft, priceCents: 1700, expectedStockVersion: 1 }, 'PUT'))
    cart = await read(a)
    assert.equal(cart.items[0].priceChanged, true)
    assert.equal(cart.subtotalCents, 13600)
    await Promise.all([
      request(inventory, 204, write(admin, { delta: -2, reason: 'Fictional recount' })),
      request(inventory, 204, write(admin, { delta: -3, reason: 'Fictional reconciliation' })),
    ])
    const history = await json(inventory + '?page=1&limit=2', 200, { cookie: admin })
    assert.equal(history.stock, 3)
    assert.equal(history.total, 3)
    assert.equal(history.items.length, 2)
    assert.equal(history.items.reduce((sum, item) => sum + item.quantityDelta, 0), -5)
    assert.ok(history.items.every((movement) => movement.adminId === adminId))
    await request(productPath, 409, write(admin, {
      ...draft, priceCents: 1700, stock: 1, expectedStockVersion: 1, stockReason: 'Stale update',
    }, 'PUT'))
    cart = await read(a)
    assert.equal(cart.items[0].availability, 'limited')
    assert.equal(cart.items[0].usableQuantity, 3)
    assert.equal(cart.subtotalCents, 5100)
    const settled = await json('/cart/items/' + id, 200, write(a, { quantity: 3 }, 'PUT'))
    assert.equal(settled.items[0].priceChanged, false)
    await add(a, id, 1, 409)

    await request(productPath, 200, write(admin, {
      ...draft, priceCents: 1700, stock: 2, expectedStockVersion: 3, stockReason: 'Fictional manual adjustment', status: 'ARCHIVED',
    }, 'PUT'))
    cart = await read(a)
    assert.equal(cart.items[0].availability, 'unavailable')
    assert.equal(cart.items[0].slug, null)
    assert.equal(cart.subtotalCents, 0)
    await add(outsider, id, 1, 409)
    await request('/shop/products/' + draft.slug, 404)
    assert.equal((await json(inventory, 200, { cookie: admin })).total, 4)
    const audit = await prisma.adminStatusChange.findMany({ where: { adminId, resource: 'INVENTORY_MOVEMENT' } })
    assert.equal(audit.length, 5)
    const cleared = await json('/cart', 200, write(a, undefined, 'DELETE'))
    assert.equal(cleared.count, 0)
    assert.equal((await read(b)).count, 2)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    try {
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.cart.deleteMany({ where: { OR: [{ user: { email: { in: [emailA, emailB] } } }, { guestDigest: { in: guestDigests } }] } })
      await prisma.inventoryMovement.deleteMany({ where: { productId: { in: products } } })
      await prisma.product.deleteMany({ where: { id: { in: products } } })
      if (category) await prisma.productCategory.delete({ where: { id: category.id } })
      await prisma.patientProfile.deleteMany({ where: { user: { email: { in: [emailA, emailB] } } } })
      await prisma.user.deleteMany({ where: { email: { in: [adminEmail, emailA, emailB] } } })
    } finally {
      await prisma.$disconnect()
    }
  }
})
