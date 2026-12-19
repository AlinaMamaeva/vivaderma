// Requires an isolated checkout, a built M7 release package with npm ci --omit=dev,
// Chrome, OpenSSL and local postgres:17.12 / nginx:alpine images. No live providers.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { once } from 'node:events'
import { isIP } from 'node:net'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const project = fileURLToPath(new URL('../', import.meta.url))
const hostname = 'vivaderma.example.invalid'
const key = () => randomBytes(32).toString('hex')

test('packaged public release through the production HTTPS header configuration', async () => {
  assert.ok(!existsSync(join(project, 'backend/.env')) && !existsSync(join(project, '.env')), 'Use a clean isolated checkout.')
  assert.ok(process.env.M8_RELEASE_PACKAGE && isAbsolute(process.env.M8_RELEASE_PACKAGE), 'Supply a separately installed release package.')
  const release = resolve(process.env.M8_RELEASE_PACKAGE), api = join(release, 'api'), web = join(release, 'web')
  assert.ok((await readFile(join(api, 'package-lock.json'))).equals(await readFile(join(project, 'package-lock.json'))))
  assert.ok(!existsSync(join(api, 'backend/.env')) && !existsSync(join(api, 'backend/dist/scripts')))
  const folder = await mkdtemp(join(dirname(release), 'vd-http-test-'))
  const database = 'vd-m8-db-' + randomBytes(8).toString('hex'), edge = 'vd-m8-nginx-' + randomBytes(8).toString('hex')
  const databaseName = 'm8_http_probe', password = key()
  const clean = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' }
  function run(command, args, env = clean, cwd = project) {
    const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 60000 })
    assert.equal(result.status, 0, `Isolated ${command} ${args[0]} failed`)
    return result.stdout.trim()
  }
  const docker = (...args) => run('docker', args)
  let probe, backend, browser, prisma
  try {
    run('docker', ['run', '--pull=never', '-d', '--name', database, '--log-driver', 'none', '--tmpfs', '/var/lib/postgresql/data',
      '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17.12'],
    { ...clean, POSTGRES_PASSWORD: password, POSTGRES_DB: databaseName })
    for (let i = 0; i < 80; i++) {
      const ready = spawnSync('docker', ['exec', database, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { env: clean })
      if (ready.status === 0) break
      assert.ok(i < 79, 'Disposable database unavailable')
      await delay(250)
    }
    const address = docker('port', database, '5432/tcp')
    assert.match(address, /^127\.0\.0\.1:\d+$/)
    assert.notEqual(address, '127.0.0.1:5432')
    const env = { ...clean, DATABASE_URL: `postgresql://postgres:${password}@${address}/${databaseName}` }
    run(join(project, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', 'backend/prisma.config.ts'], env)
    assert.equal(docker('exec', database, 'psql', '-XAt', '-U', 'postgres', '-d', databaseName, '-c', 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL'), '23')
    assert.match(docker('exec', database, 'psql', '-XAt', '-U', 'postgres', '-d', databaseName, '-c', 'SHOW server_version'), /^17\.12/)

    const tls = join(folder, 'tls')
    await mkdir(tls, { mode: 0o700 })
    const cert = join(tls, 'fullchain.pem'), privateKey = join(tls, 'privkey.pem')
    const certConfig = join(folder, 'openssl.cnf')
    await writeFile(certConfig, `[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=${hostname}\n[ext]\nsubjectAltName=DNS:${hostname}\n`)
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-sha256', '-config', certConfig, '-keyout', privateKey, '-out', cert])
    const ca = await readFile(cert)

    // Discover the exact socket peer and prove that the proxy overwrites
    // client-supplied forwarding headers before using it as a trusted peer.
    probe = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ peer: req.socket.remoteAddress, forwarded: req.headers['x-forwarded-for'], proto: req.headers['x-forwarded-proto'], supplied: req.headers.forwarded ?? null }))
    })
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const backendPort = probe.address().port
    const config = join(folder, 'edge.conf')
    // Only the upstream address differs from the reviewed reference config.
    const template = await readFile(join(project, 'deploy/release1-nginx.conf'), 'utf8')
    await writeFile(config, template.replace('http://127.0.0.1:3002', `http://host.docker.internal:${backendPort}`))
    docker('run', '--pull=never', '-d', '--name', edge, '--log-driver', 'none', '-p', '127.0.0.1::443', '-p', '127.0.0.1::80',
      '-v', `${web}:/srv/vivaderma/web:ro`, '-v', `${config}:/etc/nginx/conf.d/default.conf:ro`, '-v', `${tls}:/etc/nginx/tls:ro`,
      '--entrypoint', 'nginx', 'nginx:alpine', '-g', 'daemon off;')
    const port = Number(docker('port', edge, '443/tcp').split(':').at(-1))
    const httpPort = Number(docker('port', edge, '80/tcp').split(':').at(-1))
    const origin = `https://${hostname}:${port}`
    assert.ok(port && httpPort && port !== 443 && httpPort !== 80)
    const request = (path, { method = 'GET', headers = {}, body, plain = false } = {}) => new Promise((resolve, reject) => {
      const req = (plain ? httpRequest : httpsRequest)({ hostname: '127.0.0.1', port: plain ? httpPort : port,
        path, method, headers: { Host: hostname, ...headers }, ...(plain ? {} : { ca, servername: hostname }), timeout: 5000 }, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      })
      req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Isolated proxy request timeout'))); req.end(body)
    })
    let observed
    for (let i = 0; i < 50; i++) {
      try {
        const reply = await request('/api/proxy-probe', { headers: { 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'http', Forwarded: 'for=203.0.113.7' } })
        if (reply.status === 200) { observed = JSON.parse(reply.body); break }
      } catch { /* Bounded startup probe. */ }
      await delay(100)
    }
    assert.ok(observed && isIP(observed.peer), 'The isolated proxy must reach its owned backend probe')
    assert.notEqual(observed.forwarded, '203.0.113.7')
    assert.equal(observed.proto, 'https')
    assert.equal(observed.supplied, null)
    await new Promise(resolve => probe.close(resolve)); probe = undefined

    const products = join(folder, 'products'), treatments = join(folder, 'treatments'), privateDir = join(folder, 'private')
    const secret = key(), operations = key()
    Object.assign(process.env, env, { PUBLIC_RELEASE_ONLY: 'true', AUTH_JWT_SECRET: secret, AUTH_COOKIE_SECURE: 'true',
      PRODUCT_IMAGE_DIR: products, TREATMENT_IMAGE_DIR: treatments, PATIENT_PHOTO_DIR: privateDir })
    ;({ prisma } = await import(pathToFileURL(join(api, 'backend/dist/config/database.js')).href))
    const { issueSession, sessionFromToken } = await import(pathToFileURL(join(api, 'backend/dist/services/auth.js')).href)
    const { productImageStorage, treatmentImageStorage } = await import(pathToFileURL(join(api, 'backend/dist/storage/patient-photos.js')).href)
    const sharp = createRequire(join(api, 'package.json'))('sharp')
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#c6af9e' } }).webp().toBuffer()
    const canary = 'Fictional private canary ' + randomUUID()
    const patient = await prisma.user.create({ data: { fullName: canary, email: 'm8-private@example.test', passwordHash: 'x'.repeat(60), emailVerifiedAt: new Date(), patientProfile: { create: {} } }, include: { patientProfile: true } })
    const token = await issueSession(patient.id, patient.sessionVersion)
    assert.equal((await sessionFromToken(token)).user.id, patient.id)
    const staff = await prisma.user.create({ data: { fullName: 'Fictional Administrator', email: 'm8-staff@example.test', passwordHash: 'x'.repeat(60), role: 'ADMIN' } })
    await mkdir(privateDir, { mode: 0o700 })
    const privateKeyName = randomUUID() + '.webp'
    await writeFile(join(privateDir, privateKeyName), image, { mode: 0o600 })
    const photo = await prisma.patientPhoto.create({ data: { patientProfileId: patient.patientProfile.id, adminId: staff.id, storageKey: privateKeyName, photoDate: new Date(), type: 'BEFORE', angle: 'FRONT', status: 'PUBLISHED', publishedAt: new Date(), description: canary } })
    const category = await prisma.productCategory.create({ data: { name: 'Fictional category' } })
    const product = await prisma.product.create({ data: { categoryId: category.id, sku: 'M8-PROBE', slug: 'm8-fictional', name: 'Fictional cleanser', brand: 'Fictional brand', summary: 'Public fixture', description: '', ingredients: '', usage: '', precautions: '', size: '30 ml', priceCents: 1000, stock: 2, status: 'ACTIVE' } })
    const productKey = randomUUID() + '.webp', treatmentKey = randomUUID() + '.webp'
    await productImageStorage.put(productKey, image); await treatmentImageStorage.put(treatmentKey, image)
    const picture = await prisma.productImage.create({ data: { productId: product.id, imageKey: productKey, position: 0 } })
    await prisma.treatment.update({ where: { id: 'pore-clearing' }, data: { imageKey: treatmentKey, preparation: canary, aftercare: canary } })
    await prisma.$disconnect()
    backend = spawn(process.execPath, [join(api, 'backend/dist/index.js')], { cwd: api, env: { ...env, NODE_ENV: 'production', PUBLIC_RELEASE_ONLY: 'true',
      BACKEND_HOST: '127.0.0.1', BACKEND_PORT: String(backendPort), CORS_ORIGINS: origin, TRUSTED_PROXY_CIDRS: observed.peer,
      AUTH_JWT_SECRET: secret, OPERATIONS_TOKEN: operations, RATE_LIMIT_SECRET: key(), PRODUCT_IMAGE_DIR: products, TREATMENT_IMAGE_DIR: treatments }, stdio: ['ignore', 'pipe', 'pipe'] })
    let started = false, ready = false
    backend.stdout.on('data', bytes => { if (bytes.toString().includes('SERVER_STARTED')) started = true })
    backend.stderr.on('data', () => {})
    for (let i = 0; i < 100; i++) {
      assert.equal(backend.exitCode, null, 'Owned packaged API exited')
      if (started) {
        try { const res = await request('/api/operations/health', { headers: { Authorization: 'Bearer ' + operations } }); if (res.status === 200 && JSON.parse(res.body).health.ready) { ready = true; break } } catch { /* Bounded startup. */ }
      }
      await delay(100)
    }
    assert.ok(ready, 'Owned API must authenticate its unique operations token')
    const cookie = `__Host-vivaderma-session=${token}`
    function headers(reply, asset = false, document = false) {
      assert.equal(reply.headers['strict-transport-security'], 'max-age=31536000')
      assert.equal(reply.headers['x-frame-options'], 'DENY')
      assert.equal(reply.headers['x-content-type-options'], 'nosniff')
      assert.equal(reply.headers['referrer-policy'], 'no-referrer')
      assert.equal(reply.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
      assert.match(reply.headers['content-security-policy'], /frame-ancestors 'none'/)
      assert.doesNotMatch(reply.headers['content-security-policy'], /unsafe-inline|unsafe-eval/)
      if (document) assert.match(reply.headers['content-security-policy'], /script-src 'self'/)
      assert.equal(reply.headers['cache-control'], asset ? 'public, max-age=31536000, immutable' : 'no-store')
    }
    const redirect = await request('/contact', { plain: true }); assert.equal(redirect.status, 308); assert.equal(redirect.headers.location, `https://${hostname}/contact`); assert.equal(redirect.headers['strict-transport-security'], undefined)
    const html = await request('/'); assert.equal(html.status, 200); headers(html, false, true)
    for (const path of ['/diplomas', '/diplomas/']) {
      const response = await request(path)
      assert.equal(response.status, 200, path)
      assert.match(response.headers['content-type'], /^text\/html/)
      assert.ok(response.body.equals(html.body), path)
      headers(response, false, true)
    }
    const pdf = await request('/diplomas/sihual.pdf')
    assert.equal(pdf.status, 200); headers(pdf)
    assert.match(pdf.headers['content-type'], /^application\/pdf/)
    assert.ok(pdf.body.equals(await readFile(join(web, 'diplomas/sihual.pdf'))))
    const preview = await request('/diplomas/sihual.jpg')
    assert.equal(preview.status, 200); headers(preview)
    assert.ok(preview.body.equals(await readFile(join(web, 'diplomas/sihual.jpg'))))
    const asset = html.body.toString().match(/\/assets\/[\w.-]+\.js/)?.[0]; assert.ok(asset)
    const js = await request(asset); assert.equal(js.status, 200); headers(js, true)
    const missing = await request('/assets/PolicyDrafts-abcdefgh.js'); assert.equal(missing.status, 404); headers(missing)
    const dot = await request('/.env'); assert.equal(dot.status, 404); headers(dot)
    const mode = await request('/api/site-mode', { headers: { Origin: origin } }); assert.deepEqual(JSON.parse(mode.body), { publicOnly: true }); headers(mode); assert.equal(mode.headers['access-control-allow-origin'], origin)
    const distrust = await request('/api/site-mode', { headers: { Origin: 'https://untrusted.example.test' } }); assert.equal(distrust.headers['access-control-allow-origin'], undefined)
    const direct = await fetch(`http://127.0.0.1:${backendPort}/api/site-mode`); assert.equal(direct.headers.get('strict-transport-security'), null); assert.equal(direct.headers.get('cache-control'), 'no-store')
    for (const [method, path] of [['GET','/auth/me'],['GET','/account/photos'],['GET',`/account/photos/${photo.id}/content`],['GET',`/shop/images/${photo.id}`],['GET','/admin/dashboard'],['GET','/operations/health'],['POST','/auth/register'],['POST','/appointments'],['POST','/checkout/orders'],['POST','/stripe/sessions']]) {
      const result = await request('/api'+path, { method, headers: { Cookie: cookie, Origin: origin, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) }, body: method === 'POST' ? '{}' : undefined })
      assert.equal(result.status, 404, path); headers(result); assert.ok(!result.body.toString().includes(canary))
    }
    for (const path of [`/api/shop/images/${picture.id}`, '/api/treatments/pore-clearing/image']) {
      const response = await request(path); assert.equal(response.status, 200); assert.equal(response.headers['content-type'], 'image/webp'); assert.ok(response.body.equals(image)); headers(response)
    }
    const catalog = await request('/api/treatments'); assert.ok(!catalog.body.toString().includes(canary))

    browser = await chromium.launch({ channel: 'chrome', args: [`--host-resolver-rules=MAP ${hostname} 127.0.0.1`, '--no-proxy-server'] })
    for (const width of [1440, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, ignoreHTTPSErrors: true, serviceWorkers: 'block' })
      await context.addInitScript(() => { window.policyViolations = []; addEventListener('securitypolicyviolation', e => window.policyViolations.push(e.effectiveDirective)) })
      await context.addCookies([{ name: '__Host-vivaderma-session', value: token, url: origin, httpOnly: true, secure: true, sameSite: 'Lax' }])
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      const page = await context.newPage()
      const apiReferrers = []
      page.on('request', req => { if (req.url().startsWith(origin + '/api/')) apiReferrers.push(req.headers()['referer']) })
      for (const [path, heading] of [['/diplomas', 'Diplomas & Certificates'], ['/diplomas/', 'Diplomas & Certificates'], ['/shop', 'Fictional cleanser'], ['/shop/m8-fictional', 'Fictional cleanser'], ['/treatments', 'Pore-Clearing Facial'], ['/contact', 'Contact Us'], ['/checkout', 'Online purchasing is unavailable'], ['/account/photos', 'Page unavailable'], ['/privacy-policy', 'Page unavailable']]) {
        await page.goto(origin + path); await page.getByRole('heading', { name: heading }).waitFor()
        if (path === '/shop/m8-fictional' || path === '/treatments') {
          const fragment = path === '/treatments' ? '/api/treatments/pore-clearing/image' : `/api/shop/images/${picture.id}`
          await page.locator(`img[src*="${fragment}"]`).first().scrollIntoViewIfNeeded()
          await page.waitForFunction(fragment => [...document.images].some(img => img.src.includes(fragment) && img.naturalWidth > 0), fragment)
        }
        if (path.startsWith('/diplomas')) {
          await page.reload()
          await page.getByRole('heading', { name: heading }).waitFor()
          await page.locator('img[src$="/diplomas/sihual.jpg"]').scrollIntoViewIfNeeded()
          await page.waitForFunction(() => [...document.images].some(img => img.src.endsWith('/diplomas/sihual.jpg') && img.naturalWidth > 0))
        }
        assert.deepEqual(await page.evaluate(() => window.policyViolations), [], path)
        assert.ok(!await page.evaluate(() => document.cookie.includes('__Host-vivaderma-session')))
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path)
      }
      await page.goto(origin + '/contact')
      if (width === 390) await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.getByRole('button', { name: 'About', exact: true }).click()
      await page.getByRole('link', { name: 'Diplomas', exact: true }).click()
      await page.waitForURL(origin + '/diplomas')
      await page.getByRole('heading', { name: 'Diplomas & Certificates' }).waitFor()
      assert.deepEqual(await page.evaluate(() => window.policyViolations), [])
      assert.ok(apiReferrers.length > 0 && apiReferrers.every(value => value === undefined))
      assert.equal(await page.evaluate(() => (document.permissionsPolicy ?? document.featurePolicy).allowsFeature('camera')), false)
      assert.equal(await page.evaluate(() => (document.permissionsPolicy ?? document.featurePolicy).allowsFeature('microphone')), false)
      await page.goto(origin + '/shop'); await page.getByRole('heading', { name: 'Fictional cleanser' }).waitFor()
      await page.evaluate(() => { const script = document.createElement('script'); script.textContent = 'window.m8InlineExecuted = true'; document.body.append(script) })
      await page.waitForFunction(() => window.policyViolations.includes('script-src-elem'))
      assert.equal(await page.evaluate(() => !!window.m8InlineExecuted), false)
      await page.evaluate(() => fetch('https://blocked.example.invalid/').catch(() => {}))
      await page.waitForFunction(() => window.policyViolations.includes('connect-src'))
      const attacker = await context.newPage(); const frameMessages = []
      attacker.on('console', msg => { if (/frame-ancestors|X-Frame-Options/i.test(msg.text())) frameMessages.push(msg.text()) })
      await attacker.setContent(`<iframe src="${origin}/"></iframe>`)
      for (let i = 0; i < 40 && !frameMessages.length && !attacker.frames().some(f => f.url().startsWith('chrome-error:')); i++) await delay(100)
      assert.ok(frameMessages.length || attacker.frames().some(f => f.url().startsWith('chrome-error:')), 'The foreign frame must be refused')
      await context.close()
    }
  } finally {
    if (browser) await browser.close()
    if (probe) { probe.closeAllConnections(); await new Promise(resolve => probe.close(resolve)) }
    if (backend && backend.exitCode === null) { const exited = once(backend, 'exit'); backend.kill('SIGTERM'); const stopped = await Promise.race([exited.then(() => true), delay(35000, false, { ref: false })]); if (!stopped) { backend.kill('SIGKILL'); await exited } }
    if (prisma) await prisma.$disconnect()
    for (const name of [edge, database]) spawnSync('docker', ['rm', '-f', name], { env: clean, stdio: 'ignore' })
    await rm(folder, { recursive: true, force: true })
  }
})
