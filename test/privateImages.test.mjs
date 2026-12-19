import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { clearPrivateImages, subscribeImage } from '../src/services/privateImages.ts'

afterEach(clearPrivateImages)

const ok = () => new Response('fixture', { headers: { 'Content-Type': 'image/webp' } })
const failure = (status, code) => Response.json({ error: { code } }, { status })
const busy = () => failure(503, 'PHOTO_BUSY')

test('two slots across galleries, preview first, coalesced requests, last owner revokes the URL', async t => {
  const pending = []
  const calls = []
  t.mock.method(globalThis, 'fetch', (src, options) => {
    calls.push(src)
    assert.equal(options.credentials, 'include')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.headers['X-Step-Actor'], 'patient')
    return new Promise(resolve => pending.push(() => resolve(ok())))
  })
  const revoke = t.mock.method(URL, 'revokeObjectURL')
  const images = Array.from({ length: 24 }, (_, i) => subscribeImage('patient', String(i), 1, () => {}))
  const preview = subscribeImage('patient', '23', 2, () => {})
  images[5].unsubscribe()
  await settle()
  assert.deepEqual(calls, ['23', '0'])
  while (pending.length) {
    assert.ok(pending.length <= 2)
    pending.shift()()
    await settle()
  }
  assert.equal(calls.length, 23)
  assert.ok(!calls.includes('5'))
  images.forEach(image => image.unsubscribe())
  assert.equal(revoke.mock.callCount(), 22)
  preview.unsubscribe()
  assert.equal(revoke.mock.callCount(), 23)
})

test('only PHOTO_BUSY retries, with a bounded budget, backoff and manual restart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fetch = t.mock.method(globalThis, 'fetch', async () => busy())
  let result
  const sub = subscribeImage('actor', 'image', 1, r => { result = r })
  await settle()
  for (const delay of [250, 500, 1000]) {
    const before = fetch.mock.callCount()
    t.mock.timers.tick(delay - 1)
    assert.equal(fetch.mock.callCount(), before)
    t.mock.timers.tick(201)
    await settle()
  }
  assert.equal(fetch.mock.callCount(), 4)
  assert.ok(result.error)
  t.mock.timers.tick(60_000)
  assert.equal(fetch.mock.callCount(), 4)
  fetch.mock.mockImplementation(ok)
  sub.retry()
  sub.retry()
  await settle()
  assert.equal(fetch.mock.callCount(), 5)
  assert.match(result.url, /^blob:/)
})

test('Retry-After frees the slot and cancelled backoff never resumes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  t.mock.method(globalThis, 'fetch', async src => {
    calls.push(src)
    if (src === 'third') return ok()
    const r = busy()
    r.headers.set('Retry-After', '5')
    return r
  })
  const a = subscribeImage('p', 'first', 1, () => {})
  subscribeImage('p', 'second', 1, () => {})
  subscribeImage('p', 'third', 1, () => {})
  await settle()
  a.unsubscribe()
  t.mock.timers.tick(4999)
  assert.deepEqual(calls, ['first', 'second', 'third'])
  t.mock.timers.tick(201)
  await settle()
  assert.deepEqual(calls, ['first', 'second', 'third', 'second'])
})

test('authorization, integrity, missing objects and unrelated errors never auto-retry', async t => {
  const failures = [[401, 'AUTH_REQUIRED'], [403, 'FORBIDDEN'], [404, 'PHOTO_NOT_FOUND'],
    [500, 'INTERNAL_ERROR'], [503, 'UNAVAILABLE'], [429, 'PHOTO_BUSY'],
    [429, 'RATE_LIMIT'], [503, 'RATE_LIMIT_UNAVAILABLE'], [503, 'WORK_BUSY']]
  const fetch = t.mock.method(globalThis, 'fetch', async index => failure(...failures[index]))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let errors = 0
  failures.forEach((_, index) => subscribeImage('actor', String(index), 1, r => { if (r?.error) errors++ }))
  await settle()
  t.mock.timers.tick(60_000)
  assert.equal(errors, failures.length)
  assert.equal(fetch.mock.callCount(), failures.length)
})

test('a stale response cannot reach a new viewer or create a leaked URL', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', (_, { signal }) => new Promise(resolve => requests.push({ resolve, signal })))
  const create = t.mock.method(URL, 'createObjectURL')
  const old = []
  for (const src of ['one', 'two', 'three']) subscribeImage('old', src, 1, r => old.push(r))
  await settle()
  clearPrivateImages()
  assert.equal(requests.length, 2)
  assert.ok(requests.every(r => r.signal.aborted))
  let result
  subscribeImage('new', 'one', 1, r => { result = r })
  requests.forEach(r => r.resolve(ok()))
  await settle()
  assert.equal(create.mock.callCount(), 0)
  assert.ok(old.every(r => r === null))
  assert.equal(requests.length, 3)
  requests[2].resolve(ok())
  await settle()
  assert.ok(result.url)
  assert.equal(create.mock.callCount(), 1)
})
