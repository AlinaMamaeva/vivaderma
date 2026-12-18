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

test('H3 staff MFA, access boundaries, session security and audit', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'vd-staff-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const name = 'vd-h3-' + hex(8)
  const password = hex(24)
  function docker(...args) {
    const result = spawnSync('docker', args, { encoding: 'utf8', env: {
      HOME: process.env.HOME, PATH: process.env.PATH, POSTGRES_PASSWORD: password, POSTGRES_DB: 'h3_probe',
    } })
    assert.equal(result.status, 0, 'Docker ' + args[0] + ' failed')
    return result.stdout.trim()
  }
  docker('run', '-d', '--name', name, '--log-driver', 'none', '--tmpfs', '/var/lib/postgresql/data',
    '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17')
  t.after(() => docker('rm', '-f', name))
  for (let i = 0; i < 60; i++) {
    try { docker('exec', name, 'pg_isready', '-U', 'postgres', '-d', 'h3_probe', '-h', '127.0.0.1'); break }
    catch { if (i === 59) assert.fail('PostgreSQL readiness timeout'); await wait(500) }
  }
  const address = docker('port', name, '5432/tcp')
  assert.ok(/^127\.0\.0\.1:\d+$/.test(address) && address !== '127.0.0.1:5432')
  const env = {
    PATH: process.env.PATH, HOME: cwd, NODE_ENV: 'test', H3_ADDRESS: address,
    DATABASE_URL: 'postgresql://postgres:' + password + '@' + address + '/h3_probe',
    CORS_ORIGINS: 'https://clinic.example.test', AUTH_JWT_SECRET: hex(32), H3_MARKER: hex(16), ADMIN_MFA_KEY: hex(32), ACCOUNT_EMAIL_SECRET: hex(32),
  }
  const migration = spawnSync(join(root, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', join(root, 'backend/prisma.config.ts')],
    { cwd, env, stdio: 'pipe' })
  assert.equal(migration.status, 0, 'Isolated migration failed')
  const run = spawnSync(process.execPath, [join(root, 'backend/test/helpers/staff-probe.mjs')],
    { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'], timeout: 60000 })
  const output = run.stdout + run.stderr
  if (run.status !== 0) t.diagnostic(output.match(/staff-probe\.mjs:\d+/g)?.join(' ') ?? 'startup')
  assert.equal(run.status, 0, 'Isolated staff probe failed')
  const values = run.output[3].trim().split('\n')
  assert.ok(values.length > 8)
  for (const value of [...values, password, env.H3_MARKER, env.AUTH_JWT_SECRET, env.ADMIN_MFA_KEY, '@example.test', 'otpauth://']) {
    assert.ok(!output.includes(value), 'Protected data in diagnostic output')
  }
})
