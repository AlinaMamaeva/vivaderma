import assert from 'node:assert/strict'
import test from 'node:test'
import { clearGuestOrderCodes, readGuestOrderAccess, saveGuestOrderCode, pruneGuestOrderCodes } from '../src/services/guestOrderAccess.ts'

test('guest codes have a non-sliding tab storage lifetime and legacy codes are removed', t => {
  const id = '00000000-0000-4000-8000-000000000001'
  const other = '00000000-0000-4000-8000-000000000002'
  const code = 'a'.repeat(64)
  const key = 'vivaderma:guest-order:'
  const backing = { unrelated: 'keep' }
  const storage = new Proxy(backing, {
    get(target, name) {
      if (name === 'getItem') return k => target[k] ?? null
      if (name === 'setItem') return (k, v) => { target[k] = v }
      if (name === 'removeItem') return k => delete target[k]
      if (name === 'key') return i => Object.keys(target)[i] ?? null
      if (name === 'length') return Object.keys(target).length
      return target[name]
    },
  })
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage })
  t.after(() => { delete globalThis.sessionStorage })
  let clock = 1_000_000
  t.mock.method(Date, 'now', () => clock)
  backing[key + id] = code // Legacy raw value has unknown age.
  assert.equal(readGuestOrderAccess(id), undefined)
  assert.equal(backing[key + id], undefined)
  assert.equal(saveGuestOrderCode(id, 'invalid'), undefined)
  const first = saveGuestOrderCode(id, code)
  assert.equal(first.expiresAt, clock + 24 * 60 * 60_000)
  clock += 1_000
  assert.deepEqual(saveGuestOrderCode(id, code), first)
  assert.deepEqual(readGuestOrderAccess(id), first)
  saveGuestOrderCode(other, 'b'.repeat(64))
  clock = first.expiresAt
  pruneGuestOrderCodes()
  assert.equal(backing[key + id], undefined)
  assert.ok(backing[key + other])
  clearGuestOrderCodes()
  assert.deepEqual(backing, { unrelated: 'keep' })
})
