import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { chromium } from 'playwright-core'

// The functional runner owns this private temporary directory and removes it on exit.
export async function localSite(t) {
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-keyout','key.pem','-out','cert.pem'], { stdio: 'ignore' })
  const site = express()
  const server = createServer({ key: readFileSync('key.pem'), cert: readFileSync('cert.pem') }, site)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = 'https://127.0.0.1:' + server.address().port
  const root = fileURLToPath(new URL('../../../dist/', import.meta.url))
  return { origin, async verify(app, password, staffCookie) {
    site.use((req, res, next) => req.path.startsWith('/api/') ? app(req, res) : next())
    site.use(express.static(root))
    site.get(/.*/, (_, res) => res.sendFile('index.html', { root }))
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      const page = await browser.newPage({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
      page.setDefaultTimeout(6500)
      const failures = []
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      page.on('pageerror', e => failures.push(e.name))
      page.on('response', r => {
        const path = new URL(r.url()).pathname
        if (path.startsWith('/api/') && r.status() >= 400 && !(path === '/api/auth/me' && r.status() === 401))
          failures.push(path + ' ' + r.status())
      })
      async function visit(path) {
        await page.goto(origin + path, { waitUntil: 'networkidle' })
        assert.equal(new URL(page.url()).pathname, path)
        assert.equal(await page.locator('h1,h2').count() > 0, true, path)
        assert.deepEqual(failures, [])
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path)
      }
      for (const width of [1440,820,390]) {
        await page.setViewportSize({width,height:900})
        for (const path of ['/login','/register','/forgot-password','/reset-password','/complete-registration']) await visit(path)
      }
      await visit('/book-appointment')
      await page.selectOption('#treatment-heading + label select', 'customized')
      await page.locator('.rdp-root').waitFor()
      const dates = page.locator('td button:enabled')
      if (!await dates.count()) await page.locator('.rdp-button_next').click()
      await dates.first().click()
      await page.locator('label:has(input[name=appointment-time]:enabled)').first().click()
      await page.fill('input[name=name]', 'Synthetic Guest')
      await page.fill('input[name=email]', 'guest@example.test')
      await page.fill('input[name=phone]', '2125550102')
      await page.click('button[type=submit]')
      await page.locator('dialog[open]').waitFor()
      await visit('/login')
      await page.fill('input[name=email]', 'alice@example.test')
      await page.fill('input[name=password]', password)
      await page.click('button[type=submit]')
      await page.waitForURL(origin + '/account')
      for (const width of [1440,820,390]) {
        await page.setViewportSize({ width, height: 900 })
        for (const path of ['/account','/account/profile','/account/security','/account/appointments','/book-appointment']) await visit(path)
      }
      await page.context().clearCookies()
      const [name, value] = staffCookie.split('=')
      await page.context().addCookies([{ name, value, url: origin + '/', secure: true, httpOnly: true }])
      for (const width of [1440,820,390]) {
        await page.setViewportSize({width,height:900})
        for (const path of ['/admin/appointments','/admin/security','/admin/settings/schedule']) await visit(path)
      }
    } finally { await browser.close() }
  } }
}
