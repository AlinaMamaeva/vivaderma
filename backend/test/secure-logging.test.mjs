import assert from 'node:assert/strict'
import { fork, spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const hex = n => randomBytes(n).toString('hex')

// Use a unique loopback port and RAM-backed PGDATA. Never use a development
// connection, Compose volume or inherited provider configuration.
test('H1: API and constraint logs reject canaries, measure raw conversion exposure', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'vd-logging-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const name = 'vd-h1-' + hex(8)
  const password = hex(24)
  const dockerEnv = { PATH: process.env.PATH, HOME: process.env.HOME, POSTGRES_USER: 'postgres', POSTGRES_DB: 'h1_probe', POSTGRES_PASSWORD: password }
  function docker(...args) {
    const result = spawnSync('docker', args, { cwd: root, env: dockerEnv, encoding: 'utf8' })
    assert.equal(result.status, 0, 'Docker ' + args[0] + ' failed')
    return result.stdout.trim()
  }
  let service
  try {
    service = JSON.parse(docker('compose', '--env-file', '/dev/null', '-f', join(root, 'backend/compose.yaml'),
      'config', '--format', 'json')).services.postgres
  } catch { assert.fail('Could not resolve isolated PostgreSQL configuration') }
  // Stream Docker output to memory only. Primary errors can echo invalid
  // values even with terse logging, so never use the daemon's default log sink.
  docker('create', '--log-driver', 'none', '--name', name, '--tmpfs', '/var/lib/postgresql/data',
    '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', service.image, ...service.command)
  t.after(() => docker('rm', '-f', name))
  const attached = spawn('docker', ['start', '--attach', name], { cwd, env: dockerEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let databaseLogs = ''
  for (const stream of [attached.stdout, attached.stderr]) stream.on('data', chunk => { databaseLogs += chunk })
  const finished = once(attached, 'close')
  for (let attempt = 0; attempt < 60; attempt++) {
    try { docker('exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'h1_probe'); break }
    catch { if (attempt === 59) assert.fail('PostgreSQL startup timed out'); await wait(500) }
  }
  const address = docker('port', name, '5432/tcp')
  assert.ok(/^127\.0\.0\.1:\d+$/.test(address))
  const port = address.split(':')[1]
  assert.ok(Number(port) > 1024 && Number(port) <= 65535 && port !== '5432')
  const env = {
    H1_PORT: port, CAST_CANARY: 'cast-' + hex(12),
    PATH: process.env.PATH, HOME: cwd, NODE_ENV: 'test', AUTH_JWT_SECRET: hex(32),
    DATABASE_URL: 'postgresql://postgres:' + password + '@' + address + '/h1_probe',
    CORS_ORIGINS: 'https://synthetic.example.test', CANARY: 'h1-' + hex(12), PHONE: '20255501' + randomInt(10, 100),
  }
  const migration = spawnSync(join(root, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', join(root, 'backend/prisma.config.ts')],
    { cwd, env, stdio: 'pipe' })
  assert.equal(migration.status, 0, 'Isolated migration failed')
  const settings = docker('exec', name, 'psql', '-U', 'postgres', '-d', 'h1_probe', '-Atc',
    "SELECT current_setting('log_error_verbosity'), current_setting('log_min_error_statement'), " +
    "current_setting('log_parameter_max_length'), current_setting('log_parameter_max_length_on_error'), current_setting('log_statement')")
  assert.ok(settings === 'terse|panic|0|0|none')
  const diagnostics = docker('exec', name, 'psql', '-U', 'postgres', '-d', 'h1_probe', '-Atc',
    "SELECT current_setting('log_min_messages'), current_setting('log_min_duration_statement'), " +
    "current_setting('log_min_duration_sample'), current_setting('log_transaction_sample_rate'), current_setting('log_line_prefix')")
  assert.ok(diagnostics === 'warning|-1|-1|0|%m [%p] %e')
  const child = fork(new URL('./helpers/logging-probe.mjs', import.meta.url), [], { cwd, env, silent: true, execArgv: [] })
  const responses = []
  let logs = ''
  const protectedValues = []
  child.on('message', m => { if (m.protectedValue) protectedValues.push(m.protectedValue); else responses.push(m) })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs += chunk })
  const timeout = setTimeout(() => child.kill('SIGKILL'), 45_000)
  const [exit] = await once(child, 'close').finally(() => clearTimeout(timeout))
  assert.equal(exit, 0, 'probe failed')
  // A normal termination must still drain the server and exit successfully.
  const reserve = createServer().listen(0, '127.0.0.1')
  await once(reserve, 'listening')
  const apiPort = String(reserve.address().port)
  await new Promise(resolve => reserve.close(resolve))
  const api = spawn(process.execPath, [join(root, 'backend/dist/index.js')], {
    cwd, env: { ...env, BACKEND_PORT: apiPort }, timeout: 15000, killSignal: 'SIGKILL',
  })
  let started = false
  for (const stream of [api.stdout, api.stderr]) stream.on('data', chunk => {
    logs += chunk
    if (!started && logs.includes('SERVER_STARTED')) {
      started = true
      api.kill('SIGTERM')
    }
  })
  assert.equal((await once(api, 'close'))[0], 0)
  assert.ok(started)
  // A separate marker measures residual primary-message exposure. Never
  // include this value in a command line, a persistent artifact or TAP output.
  const primary = env.CAST_CANARY
  docker('stop', name)
  assert.equal((await finished)[0], 0)
  const pgLines = databaseLogs.split('\n')
  assert.ok(pgLines.filter(line => line.includes('22P02')).length >= 2)
  t.diagnostic('Primary conversion errors containing synthetic input: ' +
    pgLines.filter(line => line.includes('22P02') && line.includes(primary)).length)
  assert.ok(!logs.includes(primary))
  const sensitive = [env.CANARY, env.PHONE, env.AUTH_JWT_SECRET, password, ...protectedValues]
  for (const [sink, text] of [['API', logs], ['PostgreSQL', databaseLogs]]) {
    assert.ok(!sensitive.some(value => text.includes(value)), sink + ' exposed a protected value')
  }
  assert.equal(protectedValues.length, 5)
  assert.equal(responses.length, 6)
  assert.equal(new Set(responses.map(row => row.id)).size, responses.length)
  assert.ok(databaseLogs.includes('23505') && databaseLogs.includes('23503') && !/DETAIL:|STATEMENT:|parameters:/.test(databaseLogs))
  const records = logs.split('\n').filter(line => line.startsWith('{')).map(line => {
    try { return JSON.parse(line) } catch { assert.fail('Malformed diagnostic') }
  })
  for (const record of records) {
    assert.ok(Object.keys(record).every(key => ['timestamp', 'severity', 'event', 'code', 'correlationId', 'status', 'channel', 'attempt'].includes(key)))
    assert.ok(Number.isFinite(Date.parse(record.timestamp)))
    assert.ok(['warn', 'error', 'info'].includes(record.severity))
    assert.ok(/^[a-f0-9-]{36}$/.test(record.correlationId))
  }
  for (const { id, code } of responses) {
    assert.ok(records.some(row => row.correlationId === id && (row.code === code || (code === 'INTERNAL_ERROR' && ['P2002', 'P2003'].includes(row.code)))))
  }
  assert.ok(records.find(row => row.code === 'CALLBACK_SEND_FAILED')?.correlationId ===
    records.find(row => row.code === 'CALLBACK_AMBIGUOUS')?.correlationId)
  for (const code of ['P2003', 'CALLBACK_SEND_FAILED', 'CALLBACK_AMBIGUOUS', 'CALLBACK_RETRY', 'CALLBACK_QUEUE_FAILED', 'RESPONSE_INTERRUPTED', 'INTERNAL_ERROR']) {
    assert.ok(records.some(row => row.code === code), 'missing diagnostic ' + code)
  }
})

test('fatal errors retain an event and exit nonzero without printing the exception', () => {
  const marker = hex(16)
  const handler = new URL('../dist/process-errors.js', import.meta.url).href
  for (const [source, code] of [
    ['setImmediate(() => { throw new Error(process.env.CANARY) })', 'UNCAUGHT_EXCEPTION'],
    ['Promise.reject(new Error(process.env.CANARY))', 'UNHANDLED_REJECTION'],
  ]) {
    const result = spawnSync(process.execPath, ['--import', handler, '-e', source], {
      encoding: 'utf8', env: { CANARY: marker },
    })
    assert.equal(result.status, 1)
    assert.ok(result.stderr.includes(code))
    assert.ok(!(result.stderr + result.stdout).includes(marker))
  }
})

test('unsafe framework debug settings fail closed before serving requests', () => {
  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
  for (const [key, value] of [['DEBUG', 'prisma:*,express:*'], ['NODE_DEBUG', 'http']]) {
    const cwd = mkdtempSync(join(tmpdir(), 'vd-debug-'))
    try {
      const result = spawnSync(process.execPath, [entry], {
        cwd, encoding: 'utf8', timeout: 5000, env: { [key]: value, DATABASE_URL: 'postgresql://127.0.0.1:1/unused' },
      })
      assert.equal(result.status, 1)
      assert.ok(result.stderr.includes('UNSAFE_DEBUG_CONFIGURATION'))
      assert.ok(!result.stdout.includes('SERVER_STARTED'))
    } finally { rmSync(cwd, { recursive: true, force: true }) }
  }
})
