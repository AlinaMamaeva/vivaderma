// Public contact page checks against a production frontend and fictional API responses.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const origin = 'http://127.0.0.1:48580'
const root = resolve(process.env.CONTACT_PAGE_DIST ?? 'dist')
const capture = process.env.CONTACT_PAGE_SCREENSHOTS
const baseline = process.env.CONTACT_PAGE_BASELINE === '1'
const widths = [1440, 1024, 820, 390, 375]
const contactLinks = [
  ['sms:+19296272128', '+1 (929) 627-2128'],
  ['mailto:anguraberdibekova@gmail.com', 'anguraberdibekova@gmail.com'],
  ['https://www.instagram.com/angura.berdibekova/', '@angura.berdibekova'],
]
const subtitle = "We're here to support your skincare journey. Get in touch with us for appointments, treatments, and product inquiries."
const privacy = 'Please avoid sending sensitive information through general contact channels.'

async function fixture(context, mode) {
  const state = { requests: [], callbacks: [], callback: 'success', held: null }
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    if (url.origin !== origin) return route.abort()
    if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: await readFile(join(root, 'index.html')) })
    if (/^\/assets\/[\w.-]+\.(js|css|png|jpe?g|webp|svg|woff2?)$/.test(path)) return route.fulfill({ path: join(root, path.slice(1)) })
    if (path === '/favicon.ico') return route.fulfill({ path: join(root, 'favicon.ico') })
    if (path.startsWith('/api/')) state.requests.push(`${request.method()} ${path}`)
    const json = value => route.fulfill({ json: value })
    if (path === '/api/site-mode') return mode === 'unavailable'
      ? route.fulfill({ status: 503, json: { error: { code: 'SERVICE_UNAVAILABLE' } } })
      : json({ publicOnly: mode === 'public' })
    if (mode === 'normal') {
      if (path === '/api/auth/me') return route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } })
      if (path === '/api/cart') return json({ items: [], count: 0, subtotalCents: 0, currency: 'USD', mergeAdjusted: false })
      if (path === '/api/clinic/hours') return json({ weekly: [] })
      if (path === '/api/callbacks' && request.method() === 'POST') {
        state.callbacks.push(request.postDataJSON())
        if (state.held) { state.held.started(); await state.held.gate }
        return state.callback === 'error'
          ? route.fulfill({ status: 503, json: { error: { code: 'SERVICE_UNAVAILABLE', message: 'Fictional callback service error. Please try again.' } } })
          : json({ id: 'fictional-callback-reference' })
      }
    }
    return route.fulfill({ status: 404, json: { error: { code: 'FIXTURE_NOT_FOUND' } } })
  })
  return state
}

async function open(page, mode) {
  await page.goto(origin + '/contact')
  const main = page.locator('main')
  await main.getByRole('heading', { name: 'Contact Us', exact: true }).waitFor()
  if (mode === 'normal') await main.getByRole('button', { name: 'Request Callback' }).waitFor()
  else await main.getByText('Online forms and appointment booking are currently unavailable.', { exact: false }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  return main
}

async function assertContacts(main) {
  assert.equal(await main.locator('address a').count(), 3)
  for (const [href, label] of contactLinks) {
    const link = main.locator(`a[href="${href}"]`)
    assert.equal(await link.count(), 1)
    assert.ok((await link.innerText()).includes(label))
  }
}

test('contact page layout and screenshots in normal and public-only mode at five widths', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });t.after(() => browser.close())
  if (capture) await mkdir(capture, { recursive: true })
  for (const mode of ['normal', 'public']) for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 960 }, serviceWorkers: 'block' })
    try {
      const state = await fixture(context, mode), page = await context.newPage()
      const main = await open(page, mode)
      await assertContacts(main)
      assert.equal(await page.getByRole('banner').count(), 1)
      assert.equal(await page.locator('footer').count(), 1)
      assert.equal(await main.locator('form').count(), mode === 'normal' ? 1 : 0)
      if (!baseline) {
        await main.getByText(subtitle, { exact: true }).waitFor()
        const address = await main.locator('address').boundingBox()
        const callback = await main.getByRole('region', { name: 'Request a callback' }).boundingBox()
        assert.ok(width >= 820 ? address.x + address.width <= callback.x + 1 : address.y + address.height <= callback.y + 1, `column order ${mode} at ${width}px`)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `horizontal overflow ${mode} at ${width}px`)
        const links = await main.locator('address a').evaluateAll(anchors => anchors.map(a => ({ height: a.getBoundingClientRect().height, overflow: a.scrollWidth > a.clientWidth + 1 })))
        assert.ok(links.every(a => a.height >= 44 && !a.overflow), `contact link sizing ${mode} at ${width}px`)
        if (mode === 'normal') {
          assert.ok((await main.getByRole('button', { name: 'Request Callback' }).boundingBox()).height >= 44)
          assert.ok(await main.getByText(privacy, { exact: true }).count())
        } else assert.equal(state.requests.some(request => request !== 'GET /api/site-mode'), false)
      }
      if (capture) await page.screenshot({ path: join(capture, `${mode}-${width}.png`), fullPage: true, animations: 'disabled' })
      assert.equal(state.callbacks.length, 0)
      console.log(`Checked ${mode} contact at ${width}px`)
    } finally { await context.close() }
  }
})

test('callback validation, in-flight locking, error retry and success reference remain intact', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  const state = await fixture(context, 'normal'), page = await context.newPage(), main = await open(page, 'normal')
  const form = main.locator('form'), submit = form.getByRole('button', { name: 'Request Callback' })
  const name = form.getByLabel('Full name'), email = form.getByLabel('Email'), phone = form.getByLabel('Phone')
  assert.equal(await name.getAttribute('maxlength'), '120');assert.equal(await email.getAttribute('maxlength'), '254');assert.equal(await phone.getAttribute('maxlength'), '32')
  await submit.click();assert.equal(await form.evaluate(f => f.checkValidity()), false);assert.equal(state.callbacks.length, 0)
  await name.fill('Fictional Contact');await email.fill('invalid');await phone.fill('2125550101')
  await submit.click();assert.equal(await email.evaluate(input => input.validity.typeMismatch), true);assert.equal(state.callbacks.length, 0)
  await email.fill('contact@example.test')
  state.callback = 'error'
  let started, release
  const seen = new Promise(resolve => { started = resolve })
  state.held = { started, gate: new Promise(resolve => { release = resolve }) }
  try {
    await submit.click();await seen
    await form.getByRole('button', { name: 'Sending…' }).waitFor()
    assert.equal(await name.isDisabled(), true);assert.equal(await form.getByRole('button', { name: 'Sending…' }).isDisabled(), true)
    assert.equal(await form.getAttribute('aria-busy'), 'true');assert.equal(state.callbacks.length, 1)
  } finally { release();state.held = null }
  await form.getByRole('alert').filter({ hasText: 'Fictional callback service error.' }).waitFor()
  assert.equal(await name.inputValue(), 'Fictional Contact')
  state.callback = 'success';await submit.click()
  await main.getByText('Your callback request was received.', { exact: true }).waitFor()
  await main.getByText('Reference fictional-callback-reference', { exact: true }).waitFor()
  assert.equal(await main.locator('form').count(), 0)
  assert.deepEqual(state.callbacks, Array.from({ length: 2 }, () => ({ name: 'Fictional Contact', email: 'contact@example.test', phone: '2125550101' })))
})

test('unavailable mode fails closed with direct contact links and no callback or auth traffic', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 375, height: 844 }, serviceWorkers: 'block' })
  const state = await fixture(context, 'unavailable'), page = await context.newPage(), main = await open(page, 'unavailable')
  await assertContacts(main);assert.equal(await main.locator('form').count(), 0)
  await main.getByText(privacy, { exact: true }).waitFor()
  assert.ok(state.requests.every(request => request === 'GET /api/site-mode'));assert.equal(state.callbacks.length, 0)
  const first = main.locator('address a').first(), second = main.locator('address a').nth(1)
  await first.focus();await page.keyboard.press('Tab')
  assert.ok(await second.evaluate(a => a === document.activeElement && getComputedStyle(a).outlineStyle !== 'none'))
})
