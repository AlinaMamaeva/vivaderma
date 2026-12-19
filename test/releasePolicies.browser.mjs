// Run with a default production build in dist and an explicit preview build
// in POLICY_PREVIEW_DIST. All requests are intercepted fictional fixtures.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const origin = 'http://127.0.0.1:48576'
const preview = process.env.POLICY_PREVIEW_DIST
assert.ok(preview, 'Build an explicit owner-preview artifact outside the public dist folder.')
const policies = [
  ['/privacy-policy', 'Privacy Policy'], ['/terms-and-conditions', 'Terms and Conditions'],
  ['/refund-return-policy', 'Refund and Return Policy'], ['/shipping-policy', 'Shipping Policy'],
  ['/appointment-cancellation-policy', 'Appointment Cancellation Policy'],
]
const product = { id: 'fictional-product', slug: 'fictional-product', name: 'Fictional Skincare Product', brand: 'Fictional Brand', summary: 'Fixture description', priceCents: 1000, comparisonCents: null, featured: false, category: { id: 'fictional-category', name: 'Skincare' }, images: [], inStock: true, currency: 'USD', description: 'Fixture description', ingredients: '', usage: '', precautions: '', size: '30 ml' }
const treatment = { id: 'fictional-treatment', name: 'Fictional treatment', priceCents: 1000, duration: 30, summary: 'Fixture summary', details: 'Fixture description', preparation: 'Fictional unpublished preparation', aftercare: 'Fictional unpublished aftercare', hasImage: false, category: { id: 'fictional-category', name: 'Skincare', acneProgram: false } }

async function setup(t, width, root, publicOnly) {
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' })
  const forbidden = []
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: await readFile(join(root, 'index.html')) })
    if (/^\/assets\/[\w.-]+\.(js|css|png|jpe?g|webp|svg)$/.test(path)) return route.fulfill({ path: join(root, path.slice(1)) })
    if (path === '/api/site-mode') return publicOnly === 'unavailable'
      ? route.fulfill({ status: 503, json: { error: { code: 'SERVICE_UNAVAILABLE' } } })
      : route.fulfill({ json: { publicOnly } })
    if (path === '/api/shop/products') return route.fulfill({ json: { items: [product], featured: [], total: 1 } })
    if (path === '/api/shop/products/fictional-product') return route.fulfill({ json: { product, related: [] } })
    if (path === '/api/shop/categories') return route.fulfill({ json: [product.category] })
    if (path === '/api/treatments') return route.fulfill({ json: [treatment] })
    if (!publicOnly) {
      if (path === '/api/auth/me') return route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } })
      if (path === '/api/cart') return route.fulfill({ json: { items: [], count: 0, subtotalCents: 0, currency: 'USD', mergeAdjusted: false } })
      if (path === '/api/clinic/hours') return route.fulfill({ json: { weekly: [] } })
    }
    if (path.startsWith('/api/')) forbidden.push(`${route.request().method()} ${path}`)
    return route.fulfill({ status: 404, json: {} })
  })
  return { page, forbidden }
}
async function checkLayout(page, width) {
  assert.equal(await page.locator('main').count(), 1)
  assert.equal(await page.locator('main h1').count(), 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `horizontal overflow at ${width}px`)
}

test('default production artifacts exclude unpublished draft text', async () => {
  assert.ok(!(await readdir('dist/assets')).some(name => name.startsWith('PolicyDrafts-')), 'draft chunks must not exist in the production build')
  for (const name of await readdir('dist/assets')) {
    if (!name.endsWith('.js')) continue
    const data = await readFile(join('dist/assets', name), 'utf8')
    assert.ok(!data.includes('Draft for Angura') && !data.includes('No return or refund entitlement'), name)
  }
})

for (const width of [1440, 390]) {
  test(`five owner policy drafts are navigable and accessible at ${width}px`, async t => {
    const { page } = await setup(t, width, preview, false)
    await page.goto(origin + '/')
    const footer = page.getByRole('navigation', { name: 'Policy drafts' })
    await footer.waitFor()
    for (const [path, title] of policies) {
      const link = footer.getByRole('link', { name: `${title} (draft)`, exact: true })
      assert.equal(await link.getAttribute('href'), path)
      await link.focus()
      await page.keyboard.press('Enter')
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await page.getByText('Draft for Angura’s approval.', { exact: false }).waitFor()
      assert.ok(await page.locator('main h2').count() >= 3)
      assert.equal(await page.locator('main a[href^="mailto:"]').count(), 1)
      await checkLayout(page, width)
    }
  })

  test(`Release 1 public browsing, restricted routes and draft isolation at ${width}px`, async t => {
    const { page, forbidden } = await setup(t, width, 'dist', true)
    await page.goto(origin + '/shop')
    await page.getByRole('heading', { name: 'Shop Skincare' }).waitFor()
    await page.getByRole('heading', { name: product.name }).waitFor()
    await page.getByText('Prices are displayed in USD.', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: /add.*cart/i }).count(), 0)
    assert.equal(await page.getByRole('link', { name: /Sign in|Patient Portal|Book Appointment|Before.*After|About the Clinic/i }).count(), 0)
    assert.equal(await page.getByRole('navigation', { name: 'Policy drafts' }).count(), 0)
    await checkLayout(page, width)
    if (width < 768) {
      await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Shop', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Close navigation' }).click()
    }
    await page.getByRole('link', { name: new RegExp(product.name) }).click()
    await page.getByRole('heading', { name: product.name, exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: /add.*cart/i }).count(), 0)
    await checkLayout(page, width)
    await page.goto(origin + '/treatments')
    await page.getByRole('heading', { name: treatment.name }).waitFor()
    await page.getByText('Read more', { exact: true }).click()
    assert.equal(await page.getByText('Fictional unpublished preparation').count(), 0)
    assert.equal(await page.getByText('Fictional unpublished aftercare').count(), 0)
    assert.equal(await page.getByRole('link', { name: /Book Now|Book Appointment/i }).count(), 0)
    await page.goto(origin + '/contact')
    await page.getByRole('heading', { name: 'Contact Us' }).waitFor()
    assert.equal(await page.locator('main form').count(), 0)
    assert.equal(await page.locator('main a[href^="mailto:"]').count(), 1)
    for (const path of ['/cart', '/checkout', '/checkout/payment/fictional']) {
      await page.goto(origin + path)
      await page.getByRole('heading', { name: 'Online purchasing is unavailable' }).waitFor()
      assert.equal(await page.locator('main form').count(), 0)
    }
    for (const path of ['/register', '/login', '/account/photos', '/admin/patients', '/book-appointment', '/before-after', ...policies.map(([path]) => path)]) {
      await page.goto(origin + path)
      await page.getByRole('heading', { name: 'Page unavailable' }).waitFor()
      assert.equal(await page.getByText('Draft for Angura’s approval.', { exact: false }).count(), 0)
    }
    await page.goto(origin + '/website-information')
    await page.getByRole('heading', { name: 'Website information' }).waitFor()
    await checkLayout(page, width)
    assert.deepEqual(forbidden, [], 'public browsing must not request account, checkout or clinical APIs')
  })
}

test('even an owner-preview build suppresses draft routes when the server is public-only', async t => {
  const { page, forbidden } = await setup(t, 820, preview, true)
  for (const [path] of policies) {
    await page.goto(origin + path)
    await page.getByRole('heading', { name: 'Page unavailable' }).waitFor()
    assert.equal(await page.getByRole('navigation', { name: 'Policy drafts' }).count(), 0)
  }
  assert.deepEqual(forbidden, [])
})

test('an unavailable site-mode response fails closed without authentication calls', async t => {
  const { page, forbidden } = await setup(t, 820, 'dist', 'unavailable')
  await page.goto(origin + '/account/photos')
  await page.getByRole('heading', { name: 'Page unavailable' }).waitFor()
  assert.deepEqual(forbidden, [])
})
