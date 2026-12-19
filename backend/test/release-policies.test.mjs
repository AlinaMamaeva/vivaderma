import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { Client } from 'pg'
import sharp from 'sharp'

const key = () => randomBytes(32).toString('hex')
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
const envModule = new URL('../dist/config/environment.js', import.meta.url).href

test('Release 1 permits anonymous catalog reads and excludes all private and financial routers and workers', async () => {
  const database = new URL(process.env.AUTH_TEST_DATABASE_URL)
  assert.equal(database.hostname, '127.0.0.1')
  assert.notEqual(database.port, '5432')
  assert.equal(database.pathname, '/functional_release_policies')
  assert.equal(process.env.DATABASE_URL, process.env.AUTH_TEST_DATABASE_URL)
  const observer = new Client({ connectionString: database.href })
  await observer.connect()
  assert.equal((await observer.query('SELECT current_database() AS name')).rows[0].name, 'functional_release_policies')
  const folder = await mkdtemp(join(tmpdir(), 'vd-release-'))
  const privateDir = join(folder, 'private'), productDir = join(folder, 'products'), treatmentDir = join(folder, 'treatments')
  await mkdir(privateDir, { mode: 0o700 })
  const secret = key(), operations = key()
  Object.assign(process.env, {
    NODE_ENV: 'test', PUBLIC_RELEASE_ONLY: 'true', AUTH_JWT_SECRET: secret, AUTH_COOKIE_SECURE: 'false',
    OPERATIONS_TOKEN: operations, PATIENT_PHOTO_DIR: privateDir, PRODUCT_IMAGE_DIR: productDir,
    TREATMENT_IMAGE_DIR: treatmentDir, PRIVATE_PHOTO_WRITES: 'integrity-v1',
  })
  const { prisma } = await import('../dist/config/database.js')
  const { issueSession, sessionFromToken } = await import('../dist/services/auth.js')
  const { patientPhotoStorage, productImageStorage } = await import('../dist/storage/patient-photos.js')
  let child
  try {
    // A public release refuses configurations that could enable real or mock providers.
    for (const override of [
      { ACCOUNT_EMAIL_PROVIDER: 'mock' }, { ACCOUNT_EMAIL_PROVIDER: 'resend' },
      { SMS_PROVIDER: 'mock' }, { SMS_PROVIDER: 'twilio' }, { VOICE_PROVIDER: 'mock' }, { VOICE_PROVIDER: 'openai' },
      { WRITING_PROVIDER: 'mock' }, { WRITING_PROVIDER: 'openai' }, { STRIPE_PAYMENTS_ENABLED: 'true' },
      { STRIPE_LIVE_PAYMENTS_ENABLED: 'true' }, { STRIPE_SECRET_KEY: 'sk_test_fictional' }, { STRIPE_WEBHOOK_SECRET: 'whsec_fictional' },
      { DEV_CHECKOUT_ENABLED: 'true' }, { CALLBACK_EMAIL_APPROVED: 'true' }, { CALLBACK_SMS_APPROVED: 'true' },
      { SMS_EXTERNAL_APPROVED: 'true' },
    ]) {
      const processResult = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(envModule)})`], {
        env: { ...process.env, ...override }, encoding: 'utf8', timeout: 5000,
      })
      assert.notEqual(processResult.status, 0)
      assert.match(processResult.stderr, /Public release requires disabled payment and external\/mock provider settings/)
    }

    const canary = 'Fictional-Private-Patient-' + randomUUID()
    const patient = await prisma.user.create({ data: { fullName: canary, email: 'release-patient@example.test', passwordHash: 'x'.repeat(60), emailVerifiedAt: new Date(), patientProfile: { create: {} } }, include: { patientProfile: true } })
    const staff = await prisma.user.create({ data: { fullName: 'Fictional Admin', email: 'release-admin@example.test', passwordHash: 'x'.repeat(60), role: 'ADMIN' } })
    const token = await issueSession(patient.id, patient.sessionVersion)
    assert.equal((await sessionFromToken(token)).user.id, patient.id)
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#c6af9e' } }).webp().toBuffer()
    // Use the existing legacy key shape for a fictional pre-release patient record.
    const legacyKey = randomUUID() + '.webp'
    await import('node:fs/promises').then(fs => fs.writeFile(join(privateDir, legacyKey), image, { mode: 0o600 }))
    const photo = await prisma.patientPhoto.create({ data: { patientProfileId: patient.patientProfile.id, adminId: staff.id, storageKey: legacyKey, photoDate: new Date(), type: 'BEFORE', angle: 'FRONT', status: 'PUBLISHED', publishedAt: new Date(), description: canary } })
    const category = await prisma.productCategory.create({ data: { name: 'Fictional public category' } })
    const product = await prisma.product.create({ data: { categoryId: category.id, sku: 'RELEASE-PUBLIC', slug: 'release-public', name: 'Fictional public product', brand: 'Fictional brand', summary: 'Public fixture', description: '', ingredients: '', usage: '', precautions: '', size: '30 ml', priceCents: 1000, stock: 3, status: 'ACTIVE' } })
    const draft = await prisma.product.create({ data: { categoryId: category.id, sku: 'RELEASE-DRAFT', slug: 'release-draft', name: 'Unpublished fixture', brand: 'Fictional brand', summary: '', description: '', ingredients: '', usage: '', precautions: '', size: '', priceCents: 1000, status: 'DRAFT' } })
    const imageKey = randomUUID() + '.webp'
    await productImageStorage.put(imageKey, image)
    const publicImage = await prisma.productImage.create({ data: { productId: product.id, imageKey, position: 0 } })
    const draftImageKey = randomUUID() + '.webp'
    await productImageStorage.put(draftImageKey, image)
    const draftImage = await prisma.productImage.create({ data: { productId: draft.id, imageKey: draftImageKey, position: 0 } })
    await prisma.treatment.update({ where: { id: 'pore-clearing' }, data: { preparation: canary, aftercare: canary } })
    await patientPhotoStorage.probe(true)

    const snapshot = async () => {
      const tables = await observer.query("SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname='public' AND tablename <> 'rate_limit_buckets' ORDER BY 1")
      const rows = await observer.query(tables.rows.map(({ name }) => `SELECT '${name.replaceAll("'", "''")}' AS name, count(*)::text AS rows, md5(coalesce(string_agg(h,',' ORDER BY h),'')) AS fingerprint FROM (SELECT md5(to_jsonb(t)::text) h FROM ${name} t) x`).join(' UNION ALL ') + ' ORDER BY 1')
      return rows.rows
    }
    const before = await snapshot()
    const reservation = createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening')
    const port = reservation.address().port
    await new Promise(resolve => reservation.close(resolve))
    child = spawn(process.execPath, [entry], { env: { ...process.env, NODE_ENV: 'production', RATE_LIMIT_SECRET: key(), CORS_ORIGINS: 'https://vivaderma.example.test', PATIENT_PHOTO_DIR: join(folder, 'unmounted-private'), BACKEND_HOST: '127.0.0.1', BACKEND_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
    let started = false
    child.stdout.on('data', bytes => { if (bytes.toString().includes('SERVER_STARTED')) started = true })
    child.stderr.on('data', () => {})
    const base = `http://127.0.0.1:${port}/api`
    const protectedHeaders = { Authorization: 'Bearer ' + operations }
    let ops
    for (let i = 0; i < 100; i++) {
      assert.equal(child.exitCode, null, 'test backend exited during startup')
      if (started) {
        try { const res = await fetch(base + '/operations/health', { headers: protectedHeaders }); if (res.ok) { ops = await res.json(); break } } catch { /* Retry bounded startup only. */ }
      }
      await delay(100)
    }
    assert.ok(ops, 'the owned server must respond to its unique protected token')
    assert.equal(ops.health.ready, true)
    assert.equal(ops.health.storage, 'not-configured')
    for (const [name, metrics] of Object.entries(ops.workers)) {
      assert.equal(metrics.enabled, name === 'rateCleanup', name)
      if (name !== 'rateCleanup') assert.equal(metrics.runs, 0, name)
    }
    assert.ok(Object.values(ops.delivery).every(value => value === false))

    async function request(path, method = 'GET', expected = 200, authenticated = false) {
      const response = await fetch(base + path, { method, headers: {
        ...(authenticated ? { Cookie: `__Host-vivaderma-session=${token}` } : {}),
        ...(!['GET', 'HEAD'].includes(method) ? { 'Content-Type': 'application/json' } : {}),
      }, body: ['GET', 'HEAD'].includes(method) ? undefined : '{}' })
      assert.equal(response.status, expected, `${method} ${path}`)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(response.headers.get('x-frame-options'), 'DENY')
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
      assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/)
      assert.match(response.headers.get('permissions-policy'), /camera=\(\)/)
      assert.equal(response.headers.get('strict-transport-security'), null)
      if (method === 'HEAD') return
      if (response.headers.get('content-type')?.includes('json')) {
        const data = await response.json()
        assert.ok(!JSON.stringify(data).includes(canary))
        return data
      }
      return Buffer.from(await response.arrayBuffer())
    }
    assert.deepEqual(await request('/site-mode'), { publicOnly: true })
    assert.deepEqual(await request('/live'), { status: 'ok' })
    assert.deepEqual(await request('/ready'), { status: 'ready' })
    const products = await request('/shop/products')
    assert.ok(products.items.some(item => item.id === product.id))
    assert.ok(!products.items.some(item => item.id === draft.id))
    assert.equal((await request('/shop/products/release-public')).product.id, product.id)
    await request('/shop/products/release-draft', 'GET', 404)
    await request('/shop/categories')
    assert.deepEqual(await request(`/shop/images/${publicImage.id}`), image)
    await request(`/shop/images/${draftImage.id}`, 'GET', 404)
    await request(`/shop/images/${photo.id}`, 'GET', 404)
    const treatments = await request('/treatments')
    assert.ok(treatments.length > 0)
    assert.ok(treatments.every(item => item.preparation === '' && item.aftercare === ''))

    const blocked = [
      ['GET','/clinic/hours'], ['GET','/operations/health'], ['GET','/auth/me'], ['POST','/auth/login'],
      ['POST','/auth/register'], ['POST','/auth/register/complete'], ['POST','/auth/register/verify'],
      ['POST','/auth/security/forgot-password'], ['GET','/account/profile'], ['GET','/account/photos'],
      ['GET',`/account/photos/${photo.id}/content`], ['POST','/account/photo-submissions'], ['GET','/account/messages'],
      ['GET','/admin/dashboard'], ['GET','/admin/patients'], ['GET','/admin/shop/products'], ['GET','/notifications'],
      ['GET','/appointments/availability'], ['POST','/appointments'], ['POST','/callbacks'], ['POST','/contact'],
      ['GET','/cart'], ['POST','/cart/items'], ['GET','/checkout/options'], ['POST','/checkout/review'], ['POST','/checkout/orders'],
      ['GET','/stripe/pending'], ['POST','/stripe/sessions'], ['POST','/stripe/webhook'], ['GET','/orders'],
      ['POST',`/admin/orders/${product.id}/refunds`], ['POST',`/admin/orders/${product.id}/test-payment`], ['POST','/sms/twilio'],
      ['GET','/ACCOUNT/photos'], ['GET','/account/photos/'], ['GET','/shop/../account/photos'], ['POST','/shop/products'],
      ['GET','/account%2fphotos'], ['HEAD','/account/photos'],
    ]
    for (const [method, path] of blocked) {
      await request(path, method, 404)
      await request(path, method, 404, true)
    }
    assert.deepEqual(await snapshot(), before, 'public-only reads and blocked requests must leave persistent records unchanged apart from rate limits')
  } finally {
    if (child && child.exitCode === null) { const ended = once(child, 'exit'); child.kill('SIGTERM'); await ended }
    await prisma.$disconnect()
    await observer.end()
    await rm(folder, { recursive: true, force: true })
  }
})
