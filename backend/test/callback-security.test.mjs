import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const hex = length => randomBytes(length).toString('hex')

test('H2 callback delivery policy, durable claims, retries and legacy isolation', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'vd-callback-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const name = 'vd-h2-' + hex(8)
  const password = hex(24)
  function docker(...args) {
    const result = spawnSync('docker', args, { encoding: 'utf8', env: {
      HOME: process.env.HOME, PATH: process.env.PATH, POSTGRES_PASSWORD: password, POSTGRES_DB: 'h2_probe',
    } })
    assert.equal(result.status, 0, 'Docker ' + args[0] + ' failed')
    return result.stdout.trim()
  }
  docker('run', '-d', '--name', name, '--log-driver', 'none', '--tmpfs', '/var/lib/postgresql/data',
    '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17')
  t.after(() => docker('rm', '-f', name))
  for (let i = 0; i < 60; i++) {
    try { docker('exec', name, 'pg_isready', '-U', 'postgres', '-d', 'h2_probe', '-h', '127.0.0.1'); break }
    catch { if (i === 59) assert.fail('PostgreSQL readiness timeout'); await wait(500) }
  }
  const address = docker('port', name, '5432/tcp')
  assert.ok(/^127\.0\.0\.1:\d+$/.test(address) && address !== '127.0.0.1:5432')
  const env = {
    PATH: process.env.PATH, HOME: cwd, NODE_ENV: 'test', H2_ADDRESS: address,
    DATABASE_URL: 'postgresql://postgres:' + password + '@' + address + '/h2_probe',
    CORS_ORIGINS: 'https://clinic.example.test', AUTH_JWT_SECRET: hex(32), H2_MARKER: hex(16),
  }
  const migration = spawnSync(join(root, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', join(root, 'backend/prisma.config.ts')],
    { cwd, env, stdio: 'pipe' })
  assert.equal(migration.status, 0, 'Isolated migration failed')
  const run = spawnSync(process.execPath, [join(root, 'backend/test/helpers/callback-probe.mjs')],
    { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'], timeout: 60000 })
  const output = run.stdout + run.stderr
  if (run.status) t.diagnostic(output.match(/callback-probe\.mjs:\d+/g)?.join(" ") ?? "probe startup")
  // Never print a raw provider payload, an assertion's actual value or a canary.
  const checkpoints = output.match(/^checked [a-z ]+$/gm) ?? []
  for (const checkpoint of checkpoints) t.diagnostic(checkpoint)
  assert.equal(run.status, 0, 'Callback probe failed after ' + checkpoints.length + ' checkpoints')
  assert.equal(checkpoints.length, 7)
  let protectedValues
  try { protectedValues = JSON.parse(run.output[3]) } catch { assert.fail('Missing private identifiers') }
  assert.ok(Array.isArray(protectedValues) && protectedValues.length > 0)
  for (const value of [...protectedValues, password, env.H2_MARKER, env.AUTH_JWT_SECRET, '@example.test', '20255501', 'Authorization', 'Bearer ', 'Basic ']) {
    assert.ok(!output.includes(value), 'Sensitive data in captured streams')
  }
  for (const code of ['CALLBACK_RETRY', 'CALLBACK_EXHAUSTED', 'CALLBACK_ACCEPTED', 'CALLBACK_REJECTED',
    'CALLBACK_QUARANTINED', 'CALLBACK_AMBIGUOUS', 'CALLBACK_SEND_FAILED']) {
    assert.ok(output.includes(code), 'Missing diagnostic ' + code)
  }
})
