// Run after npm run build with Chrome installed. To keep browser tooling outside the project:
// tools=$(mktemp -d)
// npm install --prefix "$tools" --ignore-scripts playwright-core@1.66.1
// NODE_PATH="$tools/node_modules" node --test test/privateImages.browser.mjs
// No live API, credentials or gallery assets: all browser traffic is intercepted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const origin = 'http://127.0.0.1:48576'
const date = '2026-12-18T00:00:00Z'
const fixtures = Array.from({ length: 3 }, (_, index) => ({
  id: String(index), createdAt: date, photoDate: date, angle: 'FRONT',
  type: ['BEFORE', 'AFTER', 'PROGRESS'][index], source: 'CLINIC', status: 'PUBLISHED',
}))

test('six private gallery images share two slots and recover from PHOTO_BUSY', async t => {
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 3000 }, serviceWorkers: 'block' })
  const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#adbaba' } }).webp().toBuffer()
  let active = 0
  let peak = 0
  const attempts = new Map()
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    if (path === '/account/photos') return route.fulfill({ contentType: 'text/html', body: await readFile('dist/index.html') })
    if (/^\/assets\/[\w.-]+\.(js|css)$/.test(path)) return route.fulfill({ path: 'dist' + path })
    if (path === '/api/site-mode') return route.fulfill({ json: { publicOnly: false } })
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'viewer', role: 'PATIENT', fullName: 'Test Viewer' } } })
    if (path === '/api/account/photos') return route.fulfill({ json: fixtures })
    if (path === '/api/account/photo-submissions') {
      return route.fulfill({ json: fixtures.map(row => ({ ...row, status: 'REVIEWED' })) })
    }
    if (!path.endsWith('/content')) return route.fulfill({ json: {} })
    attempts.set(path, (attempts.get(path) ?? 0) + 1)
    const busy = ++active > 4 || attempts.size === 1 && attempts.get(path) === 1
    peak = Math.max(active, peak)
    await delay(80)
    active--
    if (busy) return route.fulfill({ status: 503, json: { error: { code: 'PHOTO_BUSY' } } })
    return route.fulfill({ contentType: 'image/webp', body: image })
  })
  await page.goto(origin + '/account/photos')
  await page.waitForFunction(() => [...document.querySelectorAll('button img')].filter(img => img.naturalWidth).length === 6 ||
    document.body.innerText.includes('Photo could not be loaded.'), null, { timeout: 10000 })
  assert.equal(await page.getByText('Photo could not be loaded.').count(), 0)
  assert.equal(peak, 2)
  assert.deepEqual([...attempts.values()].sort(), [1, 1, 1, 1, 1, 2])
  await page.locator('button[aria-label^="Open photo:"]').first().click()
  await page.locator('dialog[open] img').waitFor()
  assert.equal([...attempts.values()].reduce((a, b) => a + b), 7)
})

// Exercise the built galleries with a controllable session authority. Never use the development API.
async function sessionFixture(t, mode = 'normal') {
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1440, height: 3000 }, serviceWorkers: 'block' })
  await context.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    window.liveImages = new Set()
    window.aborts = 0
    URL.createObjectURL = blob => {
      const url = create(blob)
      window.liveImages.add(url)
      return url
    }
    URL.revokeObjectURL = url => {
      window.liveImages.delete(url)
      revoke(url)
    }
    const request = window.fetch
    window.fetch = (url, options) => {
      if (String(url).endsWith('/content')) {
        options.signal.addEventListener('abort', () => window.aborts++)
      }
      return request(url, options)
    }
  })
  const state = { valid: true, offline: false, reads: 0, checks: 0 }
  const image = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#765' } }).webp().toBuffer()
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: await readFile('dist/index.html') })
    if (/^\/assets\/[\w.-]+\.(js|css)$/.test(path)) return route.fulfill({ path: 'dist' + path })
    if (path === '/api/site-mode') return route.fulfill({ json: { publicOnly: false } })
    if (path === '/api/auth/me') {
      state.checks++
      if (state.holdNext) {
        state.holdNext = false
        await delay(650)
        return route.fulfill({ json: { user: { id: 'viewer', role: 'PATIENT', fullName: 'Test Viewer' } } }).catch(() => {})
      }
      if (state.offline) return route.abort()
      if (state.valid) return route.fulfill({ json: { user: { id: 'viewer', role: 'PATIENT', fullName: 'Test Viewer' } } })
    }
    if (!state.valid) return route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } })
    if (path === '/api/clinic/hours') return route.fulfill({ json: { weekly: [] } })
    if (path === '/api/auth/security/settings') return route.fulfill({ json: {
      provider: 'disabled', sessions: [{ current: true, id: 'fixture', createdAt: date, expiresAt: date }],
    } })
    if (path === '/api/auth/security/invitations') return route.fulfill({ json: [] })
    if ((path.startsWith('/api/auth/security/sessions') && route.request().method() === 'DELETE') ||
      (['/api/auth/security/password', '/api/auth/security/reset-password'].includes(path) && route.request().method() === 'POST')) {
      state.valid = false
      return route.fulfill({ status: 204 })
    }
    if (path === '/api/account/photos') return route.fulfill({ json: fixtures })
    if (path === '/api/account/photo-submissions') return route.fulfill({ json: fixtures.map(row => ({ ...row, status: 'REVIEWED' })) })
    if (!path.endsWith('/content')) return route.fulfill({ json: {} })
    state.reads++
    if (mode === 'busy') return route.fulfill({ status: 503, headers: { 'Retry-After': '3' }, json: { error: { code: 'PHOTO_BUSY' } } })
    if (mode === 'slow' && state.reads > 1) await delay(3500)
    await route.fulfill({ contentType: 'image/webp', body: image }).catch(() => {})
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  await page.goto(origin + '/account/photos')
  if (mode === 'normal') await page.waitForFunction(() => window.liveImages.size === 6)
  return { page, context, state }
}

async function expectCleared(page) {
  await page.waitForFunction(() => window.liveImages.size === 0 &&
    !document.querySelector('img[src^="blob:"], dialog[open], button[aria-label^="Open photo:"]'))
}

for (const [mode, button] of [['normal', 'Sign Out From All Devices'], ['slow', 'Revoke session'], ['busy', 'Sign Out From All Devices']]) {
  test('Account Security invalidates another tab during ' + mode + ' delivery', async t => {
    const { page, context, state } = await sessionFixture(t, mode)
    if (mode === 'normal') {
      await page.locator('button[aria-label^="Open photo:"]').first().click()
      await page.locator('dialog[open] img').waitFor()
    }
    const security = await context.newPage()
    security.on('dialog', dialog => dialog.accept())
    await security.goto(origin + '/account/security')
    await security.getByRole('button', { name: button, exact: true }).click()
    await security.waitForURL('**/login', { timeout: 6000 })
    assert.equal(state.valid, false)
    await expectCleared(page)
    if (mode === 'slow') assert.equal(await page.evaluate(() => window.aborts), 2)
    const calls = state.reads
    if (mode !== 'normal') await delay(3800)
    assert.equal(state.reads, calls)
    await expectCleared(page)
  })
}

for (const operation of ['password', 'reset-password']) {
  test(operation + ' removes an open comparison from another tab', async t => {
    const { page, context, state } = await sessionFixture(t)
    const selectors = page.locator('input[aria-label^="Select for comparison"]')
    await selectors.nth(0).check()
    await selectors.nth(1).check()
    await page.getByRole('button', { name: 'Compare Photos' }).click()
    await page.locator('dialog[open] img').nth(1).waitFor()
    const security = await context.newPage()
    const reset = operation === 'reset-password'
    await security.goto(origin + (reset ? '/reset-password#token=' + 'x'.repeat(43) : '/account/security'))
    const value = crypto.randomUUID()
    if (!reset) await security.locator('[name=current]').fill(crypto.randomUUID())
    await security.locator('main [name=password]').fill(value)
    await security.locator('main [name=confirm]').fill(value)
    await security.getByRole('button', { name: reset ? 'Reset password' : 'Update Password', exact: true }).click()
    await expectCleared(page)
    assert.equal(state.valid, false)
  })
}

test('a fresh preview check blocks a revoked viewer before reusing a thumbnail', async t => {
  const { page, state } = await sessionFixture(t)
  state.holdNext = true
  const held = page.waitForRequest('**/api/auth/me')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await held
  const checks = state.checks
  await page.evaluate(() => {
    window.previewDisplayed = false
    new MutationObserver(() => {
      if (document.querySelector('dialog img[src^="blob:"]')) window.previewDisplayed = true
    }).observe(document.body, { childList: true, subtree: true, attributes: true })
  })
  state.valid = false
  await page.locator('button[aria-label^="Open photo:"]').first().click()
  await expectCleared(page)
  assert.ok(state.checks > checks)
  assert.equal(await page.evaluate(() => window.previewDisplayed), false)
})

test('connectivity failure hides the gallery and recovers without logout', async t => {
  const { page, state } = await sessionFixture(t)
  state.offline = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('We could not check your session.').waitFor()
  assert.equal(await page.evaluate(() => window.liveImages.size), 0)
  assert.equal(new URL(page.url()).pathname, '/account/photos')
  state.offline = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.waitForFunction(() => window.liveImages.size === 6)
  assert.equal(state.valid, true)
})

test('a hidden gallery releases every URL and checks access before becoming visible', async t => {
  const { page, state } = await sessionFixture(t)
  const visibility = hidden => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await visibility(true)
  await page.waitForFunction(() => !window.liveImages.size && !document.querySelector('img[src^="blob:"]'))
  const calls = state.reads
  state.valid = false
  await visibility(false)
  await page.waitForURL('**/login')
  await expectCleared(page)
  assert.equal(state.reads, calls)
})

test('silent remote expiration closes an open preview on the next active-tab check', async t => {
  const { page, state } = await sessionFixture(t)
  await page.locator('button[aria-label^="Open photo:"]').first().click()
  await page.locator('dialog[open] img').waitFor()
  const start = Date.now()
  state.valid = false
  await page.waitForURL('**/login', { timeout: 40_000 })
  await expectCleared(page)
  t.diagnostic('Observed polling delay: ' + (Date.now() - start) + ' ms')
})

test('H5 query throttling and limiter failure require an explicit retry', async t => {
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' })
  let attempts = 0
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: await readFile('dist/index.html') })
    if (/^\/assets\/[\w.-]+\.(js|css)$/.test(path)) return route.fulfill({ path: 'dist' + path })
    if (path === '/api/site-mode') return route.fulfill({ json: { publicOnly: false } })
    if (path === '/api/auth/me') return route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } })
    if (path === '/api/treatments') {
      attempts++
      if (attempts === 1) return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: { error: { code: 'RATE_LIMIT' } } })
      if (attempts === 2) return route.fulfill({ status: 503, headers: { 'Retry-After': '2' }, json: { error: { code: 'RATE_LIMIT_UNAVAILABLE' } } })
      return route.fulfill({ json: [] })
    }
    if (path === '/api/clinic/hours') return route.fulfill({ json: { weekly: [] } })
    return route.fulfill({ json: {} })
  })
  await page.goto(origin + '/treatments')
  const alert = page.getByText('Treatments could not be loaded.')
  await alert.waitFor()
  await delay(2200)
  assert.equal(attempts, 1)
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.waitForFunction(() => document.body.innerText.includes('Treatments could not be loaded.'))
  await delay(2200)
  assert.equal(attempts, 2)
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.getByText('No treatments are available in this section.').waitFor()
  assert.equal(attempts, 3)
})
