// Isolated Chrome presentation and interaction checks. All API traffic is fictional.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const origin = 'http://127.0.0.1:48579'
const root = resolve(process.env.ADMIN_UI_DIST ?? 'dist')
const capture = process.env.ADMIN_UI_SCREENSHOTS
const before = process.env.ADMIN_UI_BASELINE === '1'
const patientId = '9cbff77a-7eb5-4a47-aec0-085a218f2c42'
const base = `/admin/patients/${patientId}`
const date = '2026-12-15T15:00:00Z'
const expiry = '2099-01-01T15:00:00Z'
const profile = { id: patientId, fullName: 'Avery Example', email: 'avery@example.test', phone: '+1 212 555 0101', hasAccount: true, createdAt: date, updatedAt: date }
const overview = { timeZone: 'America/New_York', appointments: [{ id: 'fictional-appointment', startsAt: '2027-01-20T15:00:00Z', status: 'CONFIRMED', treatmentName: 'Skin consultation' }], activePlan: { id: 'fictional-plan', title: 'Daily care routine', publishedAt: date } }
const office = { start: '09:00', end: '17:00' }
const initialSchedule = { timeZone: 'America/New_York', slotMinutes: 30, minAdvanceMinutes: 120, maxBookingDays: 60,
  weekly: [[], [office], [office], [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }], [office], [office], []],
  exceptions: [{ from: '2026-12-24', to: '2026-12-25', interval: null, label: 'Winter holiday' }, { from: '2027-01-04', to: '2027-01-04', interval: { start: '12:00', end: '13:00' }, label: 'Team meeting' }] }
const invitation = (id, state, linkedAt = null) => ({ id, state, createdAt: date, expiresAt: expiry, acceptedAt: state === 'ACCEPTED' ? date : null, linkedAt, delivery: { status: 'SENT' } })
const linkedData = { email: profile.email, linked: true, emailVerified: true, identityVerified: true, provider: 'mock', items: [invitation('linked', 'ACCEPTED', date), invitation('revoked', 'REVOKED'), invitation('expired', 'EXPIRED')] }
const photos = [
  { id: 'one', type: 'BEFORE', angle: 'FRONT', status: 'DRAFT', source: 'CLINIC', photoDate: '2026-12-16T00:00:00Z', description: 'Fictional portrait-format fixture.' },
  { id: 'two', type: 'AFTER', angle: 'FRONT', status: 'PUBLISHED', source: 'CLINIC', photoDate: '2026-12-15T00:00:00Z', description: 'Fictional landscape-format fixture.' },
  { id: 'three', type: 'PROGRESS', angle: 'LEFT_SIDE', status: 'PUBLISHED', source: 'PATIENT', photoDate: '2026-12-14T00:00:00Z', description: 'Fictional square-format fixture.' },
].map(p => ({ ...p, createdAt: date, visitDate: date, publishedAt: p.status === 'PUBLISHED' ? date : null }))
const submissions = [{ id: 'submission', angle: 'RIGHT_SIDE', comments: 'Fictional submission for layout review.', createdAt: date, status: 'PENDING_REVIEW', timelinePhotoId: null }]

// Different original aspect ratios make accidental cropping or stretching visible.
async function sampleImage(width, height, background, accent) {
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const edge = x < width * .09 || y < height * .09 || x >= width * .91 || y >= height * .91
    const ring = Math.abs(Math.hypot((x - width / 2) / width, (y - height / 2) / height) - .29) < .012
    const color = edge || ring ? accent : background
    pixels.set(color, (y * width + x) * 3)
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).webp().toBuffer()
}
const images = {
  one: await sampleImage(300, 420, [211, 181, 156], [132, 104, 83]),
  two: await sampleImage(420, 300, [188, 199, 181], [101, 121, 104]),
  three: await sampleImage(340, 340, [208, 190, 186], [132, 108, 112]),
  submission: await sampleImage(300, 420, [218, 203, 181], [151, 126, 97]),
}

async function fixture(context) {
  const state = { actor: 'ADMIN', staffRole: 'OWNER', patient: { ...profile }, eligible: true, conversationId: 'fictional-conversation', invitations: structuredClone(linkedData), schedule: structuredClone(initialSchedule), submissions: structuredClone(submissions), photos: structuredClone(photos), writes: [], paths: [], denied: [] }
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method()
    if (url.origin !== origin) return route.abort()
    if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: await readFile(join(root, 'index.html')) })
    if (/^\/assets\/[\w.-]+\.(js|css|png|jpe?g|webp|svg|woff2?)$/.test(path)) return route.fulfill({ path: join(root, path.slice(1)) })
    if (path === '/favicon.ico') return route.fulfill({ path: join(root, 'favicon.ico') })
    const json = value => route.fulfill({ json: value })
    if (path.startsWith('/api/')) state.paths.push(path)
    if (path === '/api/site-mode') return json({ publicOnly: false })
    if (path === '/api/auth/me') return json({ user: state.actor === 'ADMIN' ? { id: 'fictional-owner', role: 'ADMIN', staffRole: state.staffRole, fullName: 'Demo Administrator', email: 'owner@example.test' } : { id: 'fictional-viewer', role: 'PATIENT', fullName: profile.fullName, email: profile.email } })
    if (path === '/api/auth/staff/activity') return route.fulfill({ status: 204 })
    if (path.includes('/notifications')) return json({ items: [], total: 0, unread: 0 })
    if (path === '/api/clinic/hours') return json({ weekly: [] })
    if (path === '/api/admin/settings/schedule' && method === 'GET') return json(state.schedule)
    if (path.startsWith('/api/admin/settings/schedule') && method !== 'GET') {
      const body = request.postDataJSON(); state.writes.push({ path, method, body })
      const settings = { ...body, timeZone: initialSchedule.timeZone }
      if (method === 'PUT') state.schedule = settings
      return json({ settings, conflicts: method === 'POST' ? [{ id: 'fictional-conflict', startsAt: '2027-01-20T15:00:00Z', endsAt: '2027-01-20T16:00:00Z', treatmentName: 'Skin consultation' }] : [] })
    }
    if (path === '/api' + base) return json(state.patient)
    if (path === '/api' + base + '/overview') return json(overview)
    if (path === '/api/admin/patient-messages/patients/' + patientId) return json({ id: patientId, fullName: profile.fullName, hasAccount: state.patient.hasAccount, eligible: state.eligible, conversationId: state.conversationId })
    if (path === '/api/admin/patient-messages/conversations') return json({ items: [], total: 0 })
    if (path === '/api/admin/patient-messages/patients') return json({ items: [], total: 0 })
    if (path.endsWith('/conversations/fictional-conversation')) return json({ items: [], before: null, unread: 0, patient: { id: patientId, fullName: profile.fullName, hasAccount: true, eligible: true, conversationId: state.conversationId } })
    if (path === '/api' + base + '/invitations' && method === 'GET') return json(state.invitations)
    if (path.startsWith('/api' + base + '/invitations') && method !== 'GET') {
      state.writes.push({ path, method, body: request.postData() ? request.postDataJSON() : null })
      if (method === 'DELETE') state.invitations.items = state.invitations.items.map(item => item.id === 'pending' ? { ...item, state: 'REVOKED' } : item)
      else if (path.endsWith('/link')) { state.invitations.linked = true; state.invitations.emailVerified = true; state.invitations.identityVerified = true; state.invitations.items = [invitation('linked', 'ACCEPTED', date)] }
      else state.invitations.items = [invitation('pending', 'PENDING')]
      return json(state.invitations)
    }
    if (path === '/api' + base + '/photos') return json({ items: state.photos, visits: [] })
    if (path === '/api/account/photos') return json(state.photos.filter(p => p.status === 'PUBLISHED'))
    if (path === '/api' + base + '/photo-submissions' || path === '/api/account/photo-submissions') return json(state.submissions)
    if (path.endsWith('/content')) return route.fulfill({ contentType: 'image/webp', body: images[path.split('/').at(-2)] })
    if (path.endsWith('/publish') || path.endsWith('/review') || path.endsWith('/add-to-timeline')) {
      state.writes.push({ path, method });
      if (path.endsWith('/publish')) state.photos = state.photos.map(p => p.id === path.split('/').at(-2) ? { ...p, status: 'PUBLISHED', publishedAt: date } : p)
      else state.submissions = state.submissions.map(p => ({ ...p, status: path.endsWith('/review') ? 'REVIEWED' : 'ADDED_TO_TIMELINE' }))
      return route.fulfill({ status: 204 })
    }
    state.denied.push(path)
    return route.fulfill({ status: 404, json: { error: { code: 'FIXTURE_NOT_FOUND' } } })
  })
  return state
}

async function ready(page, path, title) {
  await page.goto(origin + path)
  await page.getByRole('heading', { name: title, exact: true }).first().waitFor()
  await page.evaluate(() => document.fonts.ready)
}

async function loadedPhotos(page) {
  const buttons = page.locator('button[aria-label^="Open photo:"], button[aria-label^="Open submitted photo"]')
  await buttons.first().waitFor()
  assert.ok(await buttons.count() >= 3)
  for (const button of await buttons.all()) {
    await button.scrollIntoViewIfNeeded()
    const image = button.locator('img')
    await image.waitFor()
    await image.evaluate(img => img.decode())
  }
  await page.evaluate(() => scrollTo(0, 0))
}

const pages = [
  ['schedule', '/admin/settings/schedule', 'Weekly working hours'],
  ['overview', base, 'Profile information'],
  ['messages', base + '/messages', 'Messages'],
  ['account-linking', base + '/account-linking', 'Account Linking'],
  ['admin-gallery', base + '/photos', 'Before / After'],
  ['patient-gallery', '/account/photos', 'Skin Progress Timeline'],
]

test('responsive screenshots and layout at five widths', async t => {
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  if (capture) await mkdir(capture, { recursive: true })
  for (const width of [1440, 1024, 820, 390, 375]) {
    const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 1024 }, serviceWorkers: 'block' })
    try {
      const state = await fixture(context), page = await context.newPage()
      for (const [name, path, title] of pages) {
        state.actor = name === 'patient-gallery' ? 'PATIENT' : 'ADMIN'
        await ready(page, path, title)
        if (name.endsWith('gallery')) await loadedPhotos(page)
        else if (name === 'messages') await page.getByRole('link', { name: before ? 'Message Patient' : 'Open conversation', exact: true }).waitFor()
        else if (name === 'account-linking') await page.getByText('Account linked', { exact: false }).first().waitFor()
        if (capture) await page.screenshot({ path: join(capture, `${name}-${width}.png`), fullPage: true, animations: 'disabled' })
        const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, viewport: innerWidth }))
        if (!before) {
          assert.ok(size.scroll <= size.viewport + 1, `${name} overflows at ${width}px: ${size.scroll}`)
          if (path.startsWith(base)) {
            const tabsFit = await page.getByRole('navigation', { name: 'Patient sections' }).evaluate(nav => nav.scrollWidth <= nav.clientWidth + 1)
            assert.ok(tabsFit, `Patient section tabs at ${width}px`)
          }
        }
        if (!before && name.endsWith('gallery')) {
          const frames = await page.locator('button[aria-label^="Open photo:"]').evaluateAll(buttons => buttons.map(b => {
            const r = b.getBoundingClientRect(), img = b.querySelector('img'); return { width: r.width, height: r.height, fit: getComputedStyle(img).objectFit }
          }))
          assert.ok(frames.every(f => Math.abs(f.width / f.height - 4 / 3) < .025 && f.fit === 'contain'), `photo frames at ${width}px`)
          assert.ok(frames.every(f => Math.abs(f.width - frames[0].width) < 2 && Math.abs(f.height - frames[0].height) < 2), `photo dimensions at ${width}px`)
        }
      }
      if (capture && [1440, 390].includes(width)) {
        const choices = page.getByRole('checkbox', { name: /Select for comparison/ })
        await choices.nth(0).check(); await choices.nth(1).check()
        await page.getByRole('button', { name: 'Compare Photos' }).click()
        await page.getByRole('dialog').locator('img').nth(1).waitFor()
        await page.screenshot({ path: join(capture, `patient-comparison-${width}.png`), animations: 'disabled' })
        await page.keyboard.press('Escape')
        state.actor = 'ADMIN'
        state.invitations = { ...linkedData, identityVerified: false, items: [invitation('pending', 'ACCEPTED'), invitation('revoked', 'REVOKED')] }
        await ready(page, base + '/account-linking', 'Account Linking')
        await page.getByRole('button', { name: 'Approve account linking' }).waitFor()
        await page.screenshot({ path: join(capture, `account-invitation-${width}.png`), fullPage: true, animations: 'disabled' })
      }
      assert.equal(state.writes.length, 0)
      console.log(`All six pages captured/checked at ${width}px`)
    } finally { await context.close() }
  }
})

test('schedule, message and invitation workflows retain their original payload and authorization states', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  const state = await fixture(context), page = await context.newPage()
  await ready(page, '/admin/settings/schedule', 'Weekly working hours')
  const minutes = page.getByLabel('Slot interval in minutes')
  await minutes.fill('1'); assert.equal(await minutes.evaluate(input => input.checkValidity()), false)
  await minutes.fill('30')
  const monday = page.getByRole('group', { name: 'Monday' })
  const sunday = page.getByRole('group', { name: 'Sunday' })
  const toggle = sunday.getByRole('switch', { name: 'Sunday working day' })
  await toggle.focus(); await page.keyboard.press('Space');assert.equal(await toggle.isChecked(), true)
  await toggle.uncheck();assert.equal(await toggle.isChecked(), false)
  await monday.getByRole('button', { name: 'Add interval' }).click()
  assert.equal(await monday.getByLabel('Start time').count(), 2)
  await monday.getByLabel('Start time').last().fill('12:30')
  await monday.getByRole('button', { name: 'Remove interval' }).last().click()
  assert.equal(await monday.getByLabel('Start time').count(), 1)
  await monday.getByLabel('Start time').fill('08:30')
  await page.getByRole('button', { name: 'Add blocked dates or times' }).click()
  const block = page.getByRole('group', { name: 'Block 3' })
  assert.equal(await block.getByLabel('First date').evaluate(input => input.checkValidity()), false)
  await block.getByLabel('First date').fill('2027-02-01');assert.equal(await block.getByLabel('Last date').inputValue(), '2027-02-01')
  await block.getByRole('button', { name: 'Remove block' }).click()
  await page.getByRole('button', { name: 'Check conflicts' }).click()
  await page.getByText('1 appointment conflicts with these hours.', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Save schedule' }).click()
  await page.waitForFunction(() => !!document.body.innerText.match(/saved|updated/i))
  assert.deepEqual(state.writes.slice(0, 2).map(w => [w.method, w.path]), [['POST', '/api/admin/settings/schedule/preview'], ['PUT', '/api/admin/settings/schedule']])
  assert.deepEqual(state.writes[0].body, state.writes[1].body)
  assert.deepEqual(state.writes[1].body.weekly[1], [{ start: '08:30', end: '17:00' }])
  assert.equal(state.writes[1].body.exceptions.length, 2)
  await ready(page, base, 'Profile information')
  assert.equal(await page.getByText(patientId, { exact: true }).count(), 0)
  assert.equal(await page.getByRole('link', { name: 'Message Patient' }).getAttribute('href'), '/admin/patient-messages/fictional-conversation')
  await ready(page, base + '/messages', 'Messages')
  assert.equal(await page.getByRole('link', { name: 'Open conversation' }).getAttribute('href'), '/admin/patient-messages/fictional-conversation')
  await page.getByRole('link', { name: 'Open conversation' }).click()
  await page.waitForURL(origin + '/admin/patient-messages/fictional-conversation')
  await ready(page, base + '/messages', 'Messages')
  state.conversationId = null
  await page.reload();assert.equal(await page.getByRole('link', { name: 'Open conversation' }).getAttribute('href'), '/admin/patient-messages?patient=' + patientId)
  state.eligible = false
  await page.reload();await page.getByRole('link', { name: 'Verify messaging account' }).waitFor();assert.equal(await page.getByRole('link', { name: 'Verify messaging account' }).count(), 1)
  state.staffRole = 'CLINICIAN'
  await page.reload();await page.getByText('Messaging is unavailable', { exact: false }).waitFor();assert.equal(await page.getByRole('link', { name: 'Verify messaging account' }).count(), 0)
  assert.equal(await page.getByRole('link', { name: 'Account Linking' }).count(), 0)
  await page.goto(origin + base + '/account-linking'); await page.waitForURL(origin + base)
  state.staffRole = 'OWNER'; state.eligible = true
  await ready(page, base + '/account-linking', 'Account Linking')
  await page.getByText('Account linked', { exact: false }).first().waitFor()
  assert.equal(await page.getByRole('button', { name: 'Send invitation' }).count(), 0)
  state.invitations = { ...linkedData, identityVerified: false, provider: 'disabled', items: [] }
  await page.reload();await page.getByRole('button', { name: 'Send invitation' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Send invitation' }).isDisabled(), true)
  state.invitations.provider = 'mock'
  await page.reload();await page.getByRole('button', { name: 'Send invitation' }).waitFor()
  await page.getByLabel('Email language').selectOption('ru')
  await page.getByRole('button', { name: 'Send invitation' }).click()
  await page.getByRole('button', { name: 'Revoke invitation' }).waitFor()
  assert.deepEqual(state.writes.at(-1).body, { resend: false, language: 'ru' })
  await page.getByRole('button', { name: 'Resend invitation' }).click()
  await page.getByRole('status').filter({ hasText: 'Invitation queued.' }).waitFor()
  assert.deepEqual(state.writes.at(-1).body, { resend: true, language: 'ru' })
  await page.getByRole('button', { name: 'Revoke invitation' }).click()
  await page.getByRole('button', { name: 'Send invitation' }).waitFor()
  state.invitations = { ...linkedData, linked: false, identityVerified: false, items: [invitation('pending', 'ACCEPTED')] }
  await page.reload();await page.getByLabel('In-person linking code').fill('12345678')
  assert.equal(await page.getByRole('checkbox', { name: /verified this patient/ }).evaluate(input => input.checkValidity()), false)
  await page.getByRole('checkbox', { name: /verified this patient/ }).check()
  await page.getByRole('button', { name: 'Approve account linking' }).click()
  await page.getByRole('status').filter({ hasText: 'Patient account securely linked.' }).waitFor()
  assert.deepEqual(state.writes.at(-1).body, { code: '12345678', confirmedIdentity: true })
})

test('admin publication, review and patient full-image comparison remain available', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 375, height: 844 }, serviceWorkers: 'block' })
  const state = await fixture(context), page = await context.newPage()
  await ready(page, base + '/photos', 'Before / After')
  await loadedPhotos(page)
  assert.equal(await page.getByRole('button', { name: 'Publish Photo', exact: true }).count(), 1)
  await page.getByRole('button', { name: 'Publish Photo', exact: true }).click()
  const publication = page.getByRole('dialog', { name: 'Publish Photo?' })
  await publication.getByRole('button', { name: 'Cancel' }).click()
  assert.equal(state.writes.length, 0)
  await page.getByRole('button', { name: 'Publish Photo', exact: true }).click()
  await publication.getByRole('button', { name: 'Publish Photo' }).click()
  await page.waitForFunction(() => ![...document.querySelectorAll('button')].some(b => b.textContent === 'Publish Photo'))
  assert.equal(state.writes.at(-1).path, '/api' + base + '/photos/one/publish')
  await page.getByRole('button', { name: 'Mark Reviewed' }).click()
  await page.getByRole('button', { name: 'Add to Timeline' }).waitFor()
  assert.equal(state.writes.at(-1).path, '/api' + base + '/photo-submissions/submission/review')
  state.actor = 'PATIENT'; await ready(page, '/account/photos', 'Skin Progress Timeline');await loadedPhotos(page)
  assert.equal(await page.getByRole('button', { name: 'Publish Photo' }).count(), 0)
  const choices = page.getByRole('checkbox', { name: /Select for comparison/ })
  await choices.nth(0).check();await choices.nth(1).check();assert.equal(await choices.nth(2).isDisabled(), true)
  await page.getByRole('button', { name: 'Compare Photos' }).click()
  const dialog = page.getByRole('dialog');await dialog.locator('img').nth(1).waitFor()
  const full = await dialog.locator('img').evaluateAll(images => images.map(i => ({ fit: getComputedStyle(i).objectFit, width: i.naturalWidth, height: i.naturalHeight })))
  assert.ok(full.length === 2 && full.every(i => i.fit === 'contain' && i.width && i.height))
  await page.keyboard.press('Escape');assert.equal(await dialog.count(), 0)
})
