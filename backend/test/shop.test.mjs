import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'

test('shop publication, inventory, image management, persistence and roles', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const folder = await mkdtemp(join(tmpdir(), 'vivaderma-shop-test-'))
  const privateFolder = await mkdtemp(join(tmpdir(), 'vivaderma-shop-private-isolation-'))
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, PRODUCT_IMAGE_DIR: folder, PATIENT_PHOTO_DIR: privateFolder,
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'), AUTH_COOKIE_SECURE: 'true', CORS_ORIGINS: origin,
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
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

  let admin
  let patient
  let adminId
  const productIds = []
  const categoryIds = []
  const tag = randomUUID().slice(0, 10)
  const email = `shop-admin-${tag}@example.test`
  const patientEmail = `shop-patient-${tag}@example.test`
  const password = randomBytes(20).toString('hex')
  const paths = { products: '/admin/shop/products', categories: '/admin/shop/categories' }

  async function request(path, status, { method = 'GET', body, cookie, requestOrigin = origin } = {}) {
    const multipart = body instanceof FormData
    const response = await fixtureFetch(base + path, {
      method, body: body ? multipart ? body : JSON.stringify(body) : undefined,
      headers: { Origin: requestOrigin, ...(cookie ? { Cookie: cookie } : {}), ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}) },
    })
    assert.equal(response.status, status, `${method} ${path}: ${response.status === status ? '' : await response.text()}`)
    return response
  }
  const json = async (...args) => (await request(...args)).json()
  const edit = (method, body) => ({ method, body, cookie: admin })
  const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0]
  const upload = (buffer, method = 'POST') => {
    const body = new FormData()
    body.set('photo', new Blob([buffer], { type: 'image/png' }), '../fictional.png')
    return edit(method, body)
  }

  try {
    await start()
    ;({ id: adminId } = await prisma.user.create({
      data: { email, fullName: 'Synthetic Shop Administrator', passwordHash: await hashPassword(password), role: 'ADMIN' },
    }))
    admin = cookieFrom(await request('/auth/login', 200, { method: 'POST', body: { email, password } }))
    patient = cookieFrom(await request('/auth/register', 201, {
      method: 'POST', body: { email: patientEmail, password, fullName: 'Synthetic Shop Patient' },
    }))
    for (const path of Object.values(paths)) {
      await request(path, 401)
      await request(path, 403, { cookie: patient })
      await request(path, 403, { method: 'POST', cookie: patient, body: {} })
      await request(path, 403, { ...edit('POST', {}), requestOrigin: 'https://untrusted.example.test' })
    }
    const { stats: initial } = await json(paths.products, 200, { cookie: admin })
    const category = await json(paths.categories, 201, edit('POST', { name: 'Synthetic Cleansers ' + tag }))
    categoryIds.push(category.id)
    await request(paths.categories, 409, edit('POST', { name: category.name }))
    const renamed = await json(paths.categories + '/' + category.id, 200, edit('PUT', { name: 'Synthetic Skincare ' + tag }))
    assert.notEqual(renamed.name, category.name)
    const other = await json(paths.categories, 201, edit('POST', { name: 'Synthetic Other ' + tag }))
    categoryIds.push(other.id)

    const draft = {
      name: 'Fictional Cleanser ' + tag, slug: 'fictional-cleanser-' + tag, sku: 'test-' + tag,
      brand: 'Fictional Lab ' + tag, categoryId: category.id, size: '50 mL', summary: 'Synthetic description.',
      description: 'Synthetic full description.', ingredients: 'Fictional ingredients.', usage: 'Fictional instructions.',
      precautions: 'Fictional precautions.', priceCents: 1200, comparisonCents: 1500, stock: 2, lowStockThreshold: 3,
      displayOrder: 10, status: 'DRAFT', featured: true,
    }
    for (const invalid of [
      { priceCents: -1 }, { priceCents: 2.5 }, { stock: -1 }, { stock: 1.5 }, { lowStockThreshold: -1 },
      { comparisonCents: 1199 }, { status: 'PUBLISHED' }, { slug: 'invalid slug' }, { categoryId: randomUUID() },
    ]) await request(paths.products, 400, edit('POST', { ...draft, ...invalid }))

    const add = async (data) => {
      const { id } = await json(paths.products, 201, edit('POST', data))
      productIds.push(id)
      return id
    }
    const firstId = await add(draft)
    const first = paths.products + '/' + firstId
    const publicFirst = '/shop/products/' + draft.slug
    await request(paths.products, 409, edit('POST', { ...draft, slug: 'new-' + tag, sku: draft.sku.toUpperCase() }))
    await request(paths.products, 409, edit('POST', { ...draft, sku: 'NEW-' + tag }))
    await request(publicFirst, 404)
    await request(first, 403, { method: 'PUT', body: draft, cookie: patient })
    const { items: searchSku } = await json(paths.products + '?search=' + draft.sku, 200, { cookie: admin })
    assert.deepEqual(searchSku.map(({ id }) => id), [firstId])
    assert.equal((await json('/shop/categories', 200)).some(({ id }) => id === category.id), false)

    const pic = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#dcc9bb' } }).png().toBuffer()
    const larger = await sharp({ create: { width: 6001, height: 1, channels: 3, background: '#fff' } }).png().toBuffer()
    const images = first + '/images'
    await request(images, 415, upload('not an image'))
    await request(images, 400, upload(pic.subarray(0, 13)))
    await request(images, 400, upload(larger))
    await request(images, 413, upload(Buffer.alloc(8 * 1024 * 1024 + 1)))
    await request(images, 403, { ...upload(pic), cookie: patient })
    await request(paths.products + '/' + randomUUID() + '/images', 404, upload(pic))
    assert.equal((await readdir(folder)).length, 0)
    await request(images, 204, upload(pic))
    await request(images, 204, upload(pic))
    const [a, b] = (await json(first, 200, { cookie: admin })).images
    assert.notEqual(a.id, b.id)
    const publicImage = '/shop/images/' + b.id
    await request(publicImage, 404)
    await request('/admin/shop/images/' + b.id, 403, { cookie: patient })
    await request(images + '/order', 409, edit('PUT', { ids: [a.id, randomUUID()] }))
    await request(images + '/order', 400, edit('PUT', { ids: [a.id, a.id] }))
    await request(images + '/order', 204, edit('PUT', { ids: [b.id, a.id] }))
    const replacement = await sharp(pic).resize(16, 12).jpeg().toBuffer()
    await request(images + '/' + b.id, 204, upload(replacement, 'PUT'))
    assert.equal((await readdir(folder)).length, 2)

    const active = { ...draft, status: 'ACTIVE', priceCents: 1300 }
    await request(first, 200, edit('PUT', active))
    const second = { ...draft, name: 'Fictional Balm ' + tag, sku: 'SECOND-' + tag, slug: 'fictional-balm-' + tag,
      stock: 0, status: 'ACTIVE', featured: false, priceCents: 700, displayOrder: 5 }
    const secondId = await add(second)
    const third = { ...draft, name: 'Fictional Cream ' + tag, sku: 'THIRD-' + tag, slug: 'fictional-cream-' + tag,
      categoryId: other.id, status: 'ACTIVE', featured: false, stock: 8, priceCents: 900 }
    await add(third)
    await request(paths.products + '/' + secondId + '/images/' + b.id, 404, upload(pic, 'PUT'))
    assert.equal((await readdir(folder)).length, 2)

    const info = await json(publicFirst, 200)
    assert.equal(info.product.inStock, true)
    assert.equal(info.product.priceCents, 1300)
    assert.equal(info.product.currency, 'USD')
    assert.equal(info.product.ingredients, draft.ingredients)
    assert.deepEqual(info.product.images.map(({ id }) => id), [b.id, a.id])
    assert.deepEqual(info.related.map(({ slug }) => slug), [second.slug])
    assert.equal(info.related[0].inStock, false)
    for (const hidden of ['stock', 'lowStockThreshold', 'status', 'sku', 'imageKey']) assert.equal(info.product[hidden], undefined)
    const imageRes = await request(publicImage, 200)
    assert.match(imageRes.headers.get('content-type'), /^image\/webp/)
    assert.equal(imageRes.headers.get('cache-control'), 'no-store')
    assert.equal((await sharp(Buffer.from(await imageRes.arrayBuffer())).metadata()).width, 16)

    const list = '/shop/products?categoryId=' + category.id
    assert.deepEqual((await json(list + '&limit=1&page=1&sort=price-asc', 200)).items.map(({ slug }) => slug), [second.slug])
    assert.deepEqual((await json(list + '&limit=1&page=2&sort=price-asc', 200)).items.map(({ slug }) => slug), [draft.slug])
    assert.deepEqual((await json(list + '&sort=price-desc', 200)).items.map(({ slug }) => slug), [draft.slug, second.slug])
    assert.deepEqual((await json(list + '&sort=newest', 200)).items.map(({ slug }) => slug), [second.slug, draft.slug])
    assert.deepEqual((await json(list, 200)).items.map(({ slug }) => slug), [second.slug, draft.slug])
    assert.deepEqual((await json(list + '&search=cleanser', 200)).items.map(({ slug }) => slug), [draft.slug])
    assert.equal((await json(list + '&search=' + draft.sku, 200)).total, 0)
    assert.ok((await json('/shop/products', 200)).featured.some(({ slug }) => slug === draft.slug))
    assert.equal((await json('/shop/categories', 200)).some(({ id }) => id === category.id), true)
    const { stats, items } = await json(paths.products + '?stock=low&status=ACTIVE&categoryId=' + category.id + '&search=' + tag, 200, { cookie: admin })
    assert.deepEqual(items.map(({ id }) => id), [firstId])
    assert.deepEqual(stats, { all: initial.all + 3, active: initial.active + 3, low: initial.low + 1, out: initial.out + 1 })

    await stop()
    await prisma.$disconnect()
    await start()
    const persisted = await json(publicFirst, 200)
    assert.equal(persisted.product.priceCents, 1300)
    await request(publicImage, 200)
    const deletePath = images + '/' + b.id
    const removed = await prisma.productImage.findUniqueOrThrow({ where: { id: b.id } })
    const privateBytes = Buffer.from('Fictional private storage isolation fixture')
    await writeFile(join(privateFolder, removed.imageKey), privateBytes)
    await request(paths.products + '/' + secondId + '/images', 204, upload(pic))
    const [otherImage] = (await json(paths.products + '/' + secondId, 200, { cookie: admin })).images
    await request(images, 204, upload(pic))
    const lastImage = (await json(first, 200, { cookie: admin })).images[2]

    await request(deletePath, 401, { method: 'DELETE' })
    await request(deletePath, 403, { method: 'DELETE', cookie: patient })
    await request(deletePath, 403, { ...edit('DELETE'), requestOrigin: 'https://untrusted.example.test' })
    await request(paths.products + '/' + secondId + '/images/' + b.id, 404, edit('DELETE'))
    await request(publicImage, 200)

    const afterDelete = await json(deletePath, 200, edit('DELETE'))
    assert.deepEqual(afterDelete.images.map(({ id }) => id), [a.id, lastImage.id])
    assert.deepEqual((await prisma.productImage.findMany({
      where: { productId: firstId }, orderBy: { position: 'asc' }, select: { position: true },
    })).map(({ position }) => position), [0, 1])
    assert.deepEqual((await json(publicFirst, 200)).product.images.map(({ id }) => id), [a.id, lastImage.id])
    assert.equal((await json(list, 200)).items.find(({ slug }) => slug === draft.slug).images[0].id, a.id)
    await request(publicImage, 404)
    await request('/admin/shop/images/' + b.id, 404, { cookie: admin })
    await request(deletePath, 404, edit('DELETE'))
    await request('/shop/images/' + otherImage.id, 200)
    await assert.rejects(readFile(join(folder, removed.imageKey)), { code: 'ENOENT' })
    assert.deepEqual(await readFile(join(privateFolder, removed.imageKey)), privateBytes)
    await request(images + '/order', 409, edit('PUT', { ids: [b.id, a.id, lastImage.id] }))
    await request(images + '/' + lastImage.id, 200, edit('DELETE'))
    assert.deepEqual((await json(images + '/' + a.id, 200, edit('DELETE'))).images, [])
    assert.deepEqual((await json(publicFirst, 200)).product.images, [])
    assert.equal((await json(first, 200, { cookie: admin })).status, 'ACTIVE')
    assert.equal((await readdir(folder)).length, 1)
    await request(first, 200, edit('PUT', { ...active, stock: 0, status: 'ARCHIVED', stockReason: 'Synthetic reconciliation', expectedStockVersion: 1 }))
    await request(publicFirst, 404)
    await request(publicImage, 404)
    assert.ok(!(await json('/shop/products', 200)).featured.some(({ slug }) => slug === draft.slug))
    assert.equal((await json(first, 200, { cookie: admin })).status, 'ARCHIVED')
    const secondPath = paths.products + '/' + secondId
    await request(secondPath, 401, { method: 'DELETE' })
    await request(secondPath, 403, { method: 'DELETE', cookie: patient })
    await request(secondPath, 403, { ...edit('DELETE'), requestOrigin: 'https://untrusted.example.test' })
    assert.match((await json(first, 409, edit('DELETE'))).error.message, /inventory movement/i)

    const otherKey = (await prisma.productImage.findUniqueOrThrow({ where: { id: otherImage.id } })).imageKey
    await writeFile(join(privateFolder, otherKey), privateBytes)
    const { id: cartId } = await prisma.cart.create({
      data: { guestDigest: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 60_000), items: { create: { productId: secondId, quantity: 1, quotedPriceCents: second.priceCents } } },
    })
    try {
      const deletes = await Promise.all([0, 1].map(() => fetch(base + secondPath, {
        method: 'DELETE', headers: { Origin: origin, Cookie: admin },
      })))
      assert.deepEqual(deletes.map(({ status }) => status).sort(), [204, 404])
      assert.equal(await prisma.cartItem.count({ where: { cartId } }), 0)
      await request(secondPath, 404, { cookie: admin })
      await request('/shop/products/' + second.slug, 404)
      await request('/admin/shop/images/' + otherImage.id, 404, { cookie: admin })
      await assert.rejects(readFile(join(folder, otherKey)), { code: 'ENOENT' })
      assert.deepEqual(await readFile(join(privateFolder, otherKey)), privateBytes)
      const audit = await prisma.adminStatusChange.findMany({ where: { resource: 'PRODUCT', recordId: secondId, nextStatus: 'DELETED' } })
      assert.equal(audit.length, 1)
      assert.equal(audit[0].adminId, adminId)
      assert.deepEqual(audit[0].changedFields, ['product', 'images', 'cartItems'])
    } finally {
      await prisma.cart.delete({ where: { id: cartId } })
    }

    const history = await prisma.adminStatusChange.findMany({ where: { resource: 'PRODUCT', recordId: firstId }, orderBy: { createdAt: 'asc' } })
    assert.ok(history.some(({ previousStatus, nextStatus, changedFields }) => previousStatus === 'DRAFT' && nextStatus === 'ACTIVE' && changedFields.includes('priceCents')))
    assert.ok(history.some(({ nextStatus, changedFields }) => nextStatus === 'ARCHIVED' && changedFields.includes('stock')))
    assert.ok(history.every((record) => record.adminId === adminId))
  } finally {
    await stop()
    try {
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.inventoryMovement.deleteMany({ where: { productId: { in: productIds } } })
      await prisma.productImage.deleteMany({ where: { productId: { in: productIds } } })
      await prisma.product.deleteMany({ where: { id: { in: productIds } } })
      await prisma.productCategory.deleteMany({ where: { id: { in: categoryIds } } })
      await prisma.patientProfile.deleteMany({ where: { user: { email: patientEmail } } })
      await prisma.user.deleteMany({ where: { email: { in: [email, patientEmail] } } })
    } finally {
      await prisma.$disconnect()
      await Promise.all([folder, privateFolder].map((path) => rm(path, { recursive: true, force: true })))
    }
  }
})
