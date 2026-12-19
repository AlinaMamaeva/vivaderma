// Run against a production build with any credential-free fixture requests intercepted.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
const { chromium } = createRequire(import.meta.url)('playwright-core')

const origin = 'http://127.0.0.1:48577'
const dist = process.env.BROWSER_SECURITY_DIST ?? 'dist'
const id = '00000000-0000-4000-8000-000000000001'
const otherId = '00000000-0000-4000-8000-000000000002'
const code = 'a'.repeat(64)
const storageKey = `vivaderma:guest-order:${id}`
const actor = n => ({ id: `fictional-${n}`, role: 'PATIENT', fullName: `Fictional Viewer ${n}`, email: `viewer-${n}@example.test` })

async function fixture(t, user = actor(1)) {
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const state = { user, pause: null, checks: 0, paid: false, accessRequests: [], resume: null, checkout: null, paymentRead: null, mode: false, cartItem: false }
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (url.origin !== origin) return route.abort()
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: path === '/leave' ? '<h1>Fictional other document</h1>' : await readFile(join(dist, 'index.html')) })
    if (/^\/assets\/[\w.-]+\.(js|css|png|jpg|jpeg|webp|svg)$/.test(path)) return route.fulfill({ path: join(dist, path.slice(1)) })
    if (path === '/api/site-mode') return state.mode === null ? route.fulfill({ status: 503, json: { error: { code: 'SERVICE_UNAVAILABLE' } } }) : route.fulfill({ json: { publicOnly: state.mode } })
    if (path === '/api/clinic/hours') return route.fulfill({ json: { weekly: [] } })
    const item = { productId: 'fictional-product', name: 'Fictional item', brand: 'Fictional', image: null, quantity: 1, usableQuantity: 1, unitPriceCents: 1000, totalCents: 1000, priceChanged: false, availability: 'available' }
    if (path === '/api/cart') return route.fulfill({ json: { count: state.cartItem ? 1 : 0, items: state.cartItem ? [item] : [], subtotalCents: state.cartItem ? 1000 : 0 } })
    if (path === '/api/stripe/pending') return route.fulfill({ json: null })
    if (path === '/api/checkout/options') return route.fulfill({ json: { shippingEnabled: false, pickupEnabled: true, stripe: true } })
    if (path === '/api/checkout/review') return route.fulfill({ json: { items: [{ ...item, available: true, lineTotalCents: 1000 }], subtotalCents: 1000, shippingCents: 0, taxCents: 0, totalCents: 1000, reviewed: 'fictional-review', blocked: null, pickup: null } })
    if (path === '/api/stripe/sessions') {
      if (state.checkout) { state.checkout.started(); await state.checkout.gate }
      return route.fulfill({ json: { id, url: 'https://checkout.stripe.com/fictional-m8-test', guestToken: code } })
    }
    if (path === '/api/auth/me') {
      state.checks++
      if (state.pause) await state.pause
      return state.user ? route.fulfill({ json: { user: state.user } }) : route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } })
    }
    if (path === '/api/auth/logout') { state.user = null; return route.fulfill({ status: 204 }) }
    if (path === '/api/auth/login') { state.user = actor(2); return route.fulfill({ json: { user: state.user } }) }
    if (path === '/api/account/profile') return state.user ? route.fulfill({ json: { ...state.user, phone: '2125550101' } }) : route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } })
    if (path === `/api/stripe/orders/${id}/resume`) {
      if (state.resume) { state.resume.started(); await state.resume.gate }
      return route.fulfill({ json: { url: 'https://checkout.stripe.com/fictional-m8-test' } })
    }
    if (path === `/api/stripe/orders/${otherId}`) return route.fulfill({ status: 404, json: { error: { code: 'ORDER_NOT_FOUND' } } })
    if (path === `/api/stripe/orders/${id}`) {
      state.accessRequests.push({ url: req.url(), access: req.headers()['x-order-access'] })
      if (req.headers()['x-order-access'] !== code) return route.fulfill({ status: 404, json: { error: { code: 'ORDER_NOT_FOUND' } } })
      if (state.paymentRead) { state.paymentRead.started(); await state.paymentRead.gate }
      return route.fulfill({ json: { state: state.paid ? 'PAID' : 'OPEN', needsReview: false, refundedCents: 0,
        order: { id, number: 'FICTIONAL-ORDER', paymentStatus: state.paid ? 'PAID' : 'PENDING', items: [], shippingCents: 0, taxCents: 0, totalCents: 1000 } } })
    }
    if (path.includes('/badge')) return route.fulfill({ json: { unread: 0 } })
    return route.fulfill({ json: {} })
  })
  return { context, state, page: await context.newPage() }
}

test('a suspended private document removes the profile before a fresh session check completes', async t => {
  const { page, state } = await fixture(t)
  await page.goto(origin + '/account/profile')
  await page.getByRole('heading', { name: 'My Profile' }).waitFor()
  await page.locator('input[name=email]').waitFor()
  assert.equal(await page.locator('input[name=email]').inputValue(), actor(1).email)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  assert.equal(await page.locator('input[name=email]').count(), 0)
  state.user = null
  let release
  state.pause = new Promise(resolve => { release = resolve })
  try {
    const before = state.checks
    const checked = page.waitForRequest(r => r.url().endsWith('/api/auth/me'))
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await page.waitForFunction(() => document.body.innerText.includes('Checking your session'))
    await checked
    assert.ok(state.checks >= before)
    assert.equal(await page.locator('input[name=email]').count(), 0)
  } finally { release(); state.pause = null }
  await page.waitForURL('**/login')
  assert.equal(await page.getByRole('heading', { name: 'My Profile' }).count(), 0)
})

for (const path of ['/ACCOUNT/profile', '/%61ccount/profile', '/account/%70rofile', '/account/profile']) {
 test('history guard on '+path, async t=>{
  const {page,state}=await fixture(t)
  await page.goto(origin+path)
  await page.getByRole('heading',{name:'My Profile'}).waitFor({timeout:7000})
  await page.locator('input[name=email]').waitFor({timeout:7000})
  await page.getByRole('link',{name:'View website'}).click()
  await page.waitForURL(origin+'/')
  state.user=null
  let release
  state.pause=new Promise(resolve=>{release=resolve})
  try {
   await page.goBack()
   await page.waitForFunction(()=>document.body.innerText.includes('Checking your session')||document.body.innerText.includes('My Profile'),null,{timeout:7000})
   const privateVisible=await page.getByRole('heading',{name:'My Profile'}).count()
   const oldAccountDataVisible=await page.evaluate(()=>document.body.innerText.includes('Fictional Viewer 1')||[...document.querySelectorAll('input')].some(i=>i.value==='viewer-1@example.test'))
   assert.equal(oldAccountDataVisible,false,'previous account name or email remained visible before server revalidation')
   assert.equal(privateVisible,0,'stale private content visible before server session response')
  } finally {release();state.pause=null}
  await page.waitForURL('**/login',{timeout:7000})
 })
}

test('real browser back and cross-tab logout/account switching discard private state and guest codes', async t => {
  const { context, page, state } = await fixture(t)
  await page.goto(origin + '/account/profile')
  await page.locator('input[name=email]').waitFor()
  await page.evaluate(({ storageKey, code }) => { sessionStorage.setItem(storageKey, JSON.stringify({ code, expiresAt: Date.now() + 60_000 })); sessionStorage.setItem('unrelated', 'keep') }, { storageKey, code })
  const other = await context.newPage()
  await other.goto(origin + '/account/profile')
  await other.locator('input[name=email]').waitFor()
  await other.getByRole('button', { name: 'Patient account' }).click()
  await other.getByText('Sign out', { exact: true }).click()
  await other.waitForURL('**/login')
  await page.waitForURL('**/login')
  assert.equal(state.user, null)
  assert.equal(await page.evaluate(k => sessionStorage.getItem(k), storageKey), null)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('unrelated')), 'keep')
  // A different user logs in and the old document must not reveal the first user's data.
  const login = other.locator('form').filter({ has: other.locator('input[name=password]') })
  await login.getByLabel('Email address').fill('viewer-2@example.test')
  await login.getByLabel('Password').fill('Fictional-password-2')
  await login.getByRole('button', { name: 'Sign in', exact: true }).click()
  await other.waitForURL('**/account')
  assert.equal(state.user.id, actor(2).id)
  await page.goto(origin + '/account/profile')
  await page.locator('input[name=email]').waitFor()
  assert.equal(await page.locator('input[name=email]').inputValue(), actor(2).email)
  assert.equal(await page.evaluate(k => sessionStorage.getItem(k), storageKey), null)
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [])
  await page.goto(origin + '/leave')
  await other.goto(origin + '/account/profile')
  await other.getByRole('button', { name: 'Patient account' }).click()
  await other.getByText('Sign out', { exact: true }).click()
  await other.waitForURL('**/login')
  await page.goBack()
  await page.waitForURL('**/login')
  assert.equal(await page.getByRole('heading', { name: 'My Profile' }).count(), 0)
})

test('legacy guest codes are discarded, manual recovery stays usable and terminal results clear storage', async t => {
  const { page, state } = await fixture(t, null)
  const consoleMessages = []
  page.on('console', message => consoleMessages.push(message.text()))
  await page.addInitScript(({ storageKey, code }) => { if (!sessionStorage.getItem(storageKey)) sessionStorage.setItem(storageKey, code) }, { storageKey, code })
  await page.goto(origin + `/checkout/payment/${id}`)
  await page.waitForFunction(() => !!document.querySelector('input[name=access]') || document.body.innerText.includes('FICTIONAL-ORDER'))
  assert.equal(await page.getByLabel('Guest order access code').count(), 1)
  assert.equal(await page.evaluate(k => sessionStorage.getItem(k), storageKey), null)
  await page.getByLabel('Guest order access code').fill(code)
  await page.getByRole('button', { name: 'Open order' }).click()
  await page.getByRole('heading', { name: 'FICTIONAL-ORDER' }).waitFor()
  const entry = await page.evaluate(k => JSON.parse(sessionStorage.getItem(k)), storageKey)
  assert.equal(entry.code, code)
  assert.ok(entry.expiresAt > Date.now() && entry.expiresAt <= Date.now() + 24 * 60 * 60_000)
  assert.ok(state.accessRequests.some(request => request.access === code))
  assert.ok(state.accessRequests.every(request => !request.url.includes(code)))
  assert.ok(!page.url().includes(code))
  state.paid = true
  await page.getByRole('heading', { name: 'Order confirmation' }).waitFor({ timeout: 10000 })
  await page.waitForFunction(k => sessionStorage.getItem(k) === null, storageKey)
  assert.ok(consoleMessages.every(message => !message.includes(code)))
})

function heldResponse() {
  let started, release
  const seen = new Promise(resolve => { started = resolve })
  const gate = new Promise(resolve => { release = resolve })
  return { started, release, seen, gate }
}

async function paymentFixture(t, user = null) {
  const { context, page, state } = await fixture(t, user)
  let attemptedRedirect = false
  await context.route('https://checkout.stripe.com/**', route => { attemptedRedirect = true; return route.abort() })
  await page.addInitScript(({ storageKey, code }) => {
    if (!sessionStorage.getItem('seeded-fixture')) {
      sessionStorage.setItem('seeded-fixture', 'yes')
      sessionStorage.setItem(storageKey, JSON.stringify({ code, expiresAt: Date.now() + 60_000 }))
    }
  }, { storageKey, code })
  await page.goto(origin + `/checkout/payment/${id}`)
  await page.getByRole('heading', { name: 'FICTIONAL-ORDER' }).waitFor()
  return { context, page, state, redirect: () => attemptedRedirect }
}

async function broadcastChange(context) {
  const other = await context.newPage()
  await other.goto(origin + '/leave')
  await other.evaluate(() => { const channel = new BroadcastChannel('vivaderma-session'); channel.postMessage('changed'); channel.close() })
}

for (const change of ['route exit', 'order change', 'logout', 'account switch', 'guest session clear']) {
  test(`late payment resume cannot redirect after ${change}`, async t => {
    const { context, page, state, redirect } = await paymentFixture(t, change === 'logout' ? actor(1) : null)
    const response = state.resume = heldResponse()
    try {
      await page.getByRole('button', { name: 'Resume Stripe payment' }).click()
      await response.seen
      if (change === 'route exit') {
        await page.getByRole('link', { name: 'Back to cart' }).click()
        await page.waitForURL('**/cart')
      } else if (change === 'order change') {
        // Exercise a same-document history transition within the payment route.
        await page.evaluate(otherId => {
          const next = { ...history.state, key: 'fictional-other-order', idx: (history.state?.idx ?? 0) + 1 }
          history.pushState(next, '', `/checkout/payment/${otherId}`)
          window.dispatchEvent(new PopStateEvent('popstate', { state: next }))
        }, otherId)
        await page.getByLabel('Guest order access code').waitFor()
      } else if (change === 'logout') {
        const other = await context.newPage()
        await other.goto(origin + '/account/profile')
        await other.getByRole('button', { name: 'Patient account' }).click()
        await other.getByText('Sign out', { exact: true }).click()
        await other.waitForURL('**/login')
        await page.waitForFunction(k => sessionStorage.getItem(k) === null, storageKey)
      } else {
        if (change === 'account switch') state.user = actor(2)
        await broadcastChange(context)
        await page.waitForFunction(k => sessionStorage.getItem(k) === null, storageKey)
      }
      const completed = page.waitForResponse(r => r.url().endsWith('/resume'))
      response.release()
      await completed
      // Give a delivered response and its navigation callback a turn to execute.
      await delay(300)
      assert.equal(redirect(), false)
    } finally { response.release() }
  })
}

test('a current payment resume can still navigate to the provider', async t => {
  const { page, redirect } = await paymentFixture(t)
  const providerRequest = page.waitForEvent('requestfailed', { predicate: r => r.url().startsWith('https://checkout.stripe.com/') })
  await page.getByRole('button', { name: 'Resume Stripe payment' }).click()
  await providerRequest
  assert.equal(redirect(), true)
})

test('session clear invalidates mounted guest order and a delayed status response', async t => {
  const { context, page, state } = await paymentFixture(t)
  const response = state.paymentRead = heldResponse()
  try {
    // The existing polling query must have sent the original credential.
    await response.seen
    const requestsBeforeClear = state.accessRequests.length
    await broadcastChange(context)
    await page.waitForFunction(k => sessionStorage.getItem(k) === null, storageKey)
    response.release()
    await page.waitForFunction(() => !!document.querySelector('input[name=access]') || document.body.innerText.includes('FICTIONAL-ORDER'), null, { timeout: 7000 })
    assert.equal(await page.getByRole('heading', { name: 'FICTIONAL-ORDER' }).count(), 0)
    assert.equal(state.accessRequests.slice(requestsBeforeClear).some(r => r.access === code), false)
    assert.equal(await page.evaluate(k => sessionStorage.getItem(k), storageKey), null)
  } finally { response.release() }
})

test('late hosted checkout response cannot save a guest code or redirect after route exit', async t => {
  const { context, page, state } = await fixture(t, null)
  let redirected = false
  await context.route('https://checkout.stripe.com/**', route => { redirected = true; return route.abort() })
  state.cartItem = true
  const response = state.checkout = heldResponse()
  try {
    await page.goto(origin + '/checkout')
    const checkout = page.locator('main')
    await checkout.getByRole('heading', { name: 'Contact Information' }).waitFor()
    await checkout.getByLabel('Full name').fill('Fictional Guest')
    await checkout.getByLabel('Email address').fill('guest@example.test')
    await checkout.getByLabel('Phone number').fill('2125550101')
    await page.getByRole('button', { name: 'Review order' }).click()
    await page.getByLabel('I confirm the products and current total.').check()
    await page.getByRole('button', { name: 'Continue to secure payment' }).click()
    await response.seen
    await page.getByRole('link', { name: 'Back to Shopping Bag' }).click()
    await page.waitForURL('**/cart')
    const completed = page.waitForResponse(r => r.url().endsWith('/stripe/sessions'))
    response.release()
    await completed
    await delay(300)
    assert.equal(redirected, false)
    assert.equal(await page.evaluate(k => sessionStorage.getItem(k), storageKey), null)
  } finally { response.release() }
})

test('mode outage blocks payment but preserves unexpired guest recovery until confirmed public-only', async t => {
  const { page, state } = await fixture(t, null)
  state.mode = null
  const entry = { code, expiresAt: Date.now() + 60_000 }
  const expiredKey = `vivaderma:guest-order:${otherId}`
  await page.addInitScript(({ storageKey, entry, expiredKey }) => {
    if (!sessionStorage.getItem('seeded-fixture')) {
      sessionStorage.setItem('seeded-fixture', 'yes')
      sessionStorage.setItem(storageKey, JSON.stringify(entry))
      sessionStorage.setItem(expiredKey, JSON.stringify({ ...entry, expiresAt: Date.now() - 1 }))
    }
  }, { storageKey, entry, expiredKey })
  await page.goto(origin + `/checkout/payment/${id}`)
  await page.getByRole('heading', { name: 'Online purchasing is unavailable' }).waitFor()
  assert.equal(state.accessRequests.length, 0)
  assert.equal(await page.evaluate(k => sessionStorage.getItem(k), expiredKey), null)
  assert.deepEqual(await page.evaluate(k => JSON.parse(sessionStorage.getItem(k)), storageKey), entry)
  state.mode = false
  await page.reload()
  await page.getByRole('heading', { name: 'FICTIONAL-ORDER' }).waitFor()
  assert.deepEqual(await page.evaluate(k => JSON.parse(sessionStorage.getItem(k)), storageKey), entry)
  state.mode = true
  await page.reload()
  await page.getByRole('heading', { name: 'Online purchasing is unavailable' }).waitFor()
  await page.waitForFunction(k => sessionStorage.getItem(k) === null, storageKey)
})


test('explicit cross-tab invalidation clears guest recovery during mode outage', async t => {
  const { context, page, state } = await fixture(t, null)
  state.mode = null
  await page.addInitScript(({ storageKey, code }) => {
    sessionStorage.setItem(storageKey, JSON.stringify({ code, expiresAt: Date.now() + 60_000 }))
  }, { storageKey, code })
  await page.goto(origin + `/checkout/payment/${id}`)
  await page.getByRole('heading', { name: 'Online purchasing is unavailable' }).waitFor()
  assert.ok(await page.evaluate(k => sessionStorage.getItem(k), storageKey))
  await broadcastChange(context)
  await page.waitForFunction(k => sessionStorage.getItem(k) === null, storageKey)
  assert.equal(state.accessRequests.length, 0)
})
