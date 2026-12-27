import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const suites = ['release10', 'release9', 'release8', 'release7', 'release6', 'release5', 'release4', 'release3', 'auth', 'admin', 'patients', 'clinical', 'photos', 'routine', 'management', 'shop', 'cart', 'orders', 'stripe', 'messaging', 'voice', 'sms', 'writing', 'account-security', 'database-driver', 'release-policies']
let concurrency = 1
let seed
const selected = []
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--concurrency=')) {
    concurrency = Number(arg.slice('--concurrency='.length))
    assert.ok(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= suites.length, 'Invalid test concurrency.')
  } else if (arg.startsWith('--seed=')) {
    seed = arg.slice('--seed='.length)
    assert.match(seed, /^\d+$/, 'Use a numeric test randomization seed.')
  } else {
    assert.ok(suites.includes(arg) && !selected.includes(arg), 'Unknown or duplicate functional suite: ' + arg)
    selected.push(arg)
  }
}
const order = selected.length ? selected : [...suites]
if (seed !== undefined) {
  const rank = suite => createHash('sha256').update(seed + ':' + suite).digest('hex')
  order.sort((a, b) => rank(a).localeCompare(rank(b)))
}
const project = fileURLToPath(new URL('../../', import.meta.url))
assert.notEqual(process.platform, 'win32', 'The functional runner requires POSIX process-group cleanup.')
let directory
const name = 'vd-functional-' + randomBytes(8).toString('hex')
const password = randomBytes(32).toString('hex')
// Never forward a developer's .env, provider credentials, database URL, or debug flags.
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' }
const dockerEnv = { ...cleanEnv, POSTGRES_PASSWORD: password, POSTGRES_DB: 'functional_template' }
let provisioning = false
let interrupted = false
const active = new Set()

// Only ever signal a group created by our own detached spawn, never a process
// name, listening port, or process group inherited from the application.
function signalGroup(group, signal) {
  assert.ok(Number.isInteger(group.pid) && group.pid > 1)
  try { process.kill(-group.pid, signal); return true }
  catch (error) { if (error.code === 'ESRCH') return false; throw error }
}

async function waitForGroupExit(group, milliseconds) {
  const deadline = performance.now() + milliseconds
  while (signalGroup(group, 0)) {
    if (performance.now() >= deadline) return false
    await delay(50)
  }
  return true
}

function cleanGroup(group) {
  // An exit and an interruption can request cleanup concurrently.
  return group.cleanup ??= (async () => {
    if (!signalGroup(group, 'SIGTERM')) return false
    if (await waitForGroupExit(group, 5000)) return false
    signalGroup(group, 'SIGKILL')
    assert.ok(await waitForGroupExit(group, 3000), 'Test-owned process group did not terminate.')
    return true
  })()
}
const stop = () => {
  interrupted = true
  for (const group of active) void cleanGroup(group).catch(() => {})
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
function docker(...args) {
  const result = spawnSync('docker', args, { cwd: directory, env: dockerEnv, encoding: 'utf8' })
  assert.equal(result.status, 0, `Disposable PostgreSQL command failed (${args[0]}).`)
  return result.stdout.trim()
}

async function run(suite, url) {
  if (interrupted) return false
  const database = 'functional_' + suite.replaceAll('-', '_')
  docker('exec', name, 'psql', '-XAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${database} TEMPLATE functional_template`)
  const cwd = join(directory, suite)
  await mkdir(cwd)
  if (interrupted) return false
  const databaseUrl = url + database
  const shuffle = seed === undefined ? [] : ['--test-randomize', '--test-random-seed=' + seed]
  const start = performance.now()
  const child = spawn(process.execPath, [...shuffle, '--test', join(project, 'backend/test', `${suite}.test.mjs`)], {
    cwd, detached: true,
    env: { ...cleanEnv,
      // Match the parent's temporary root when macOS supplies a per-user TMPDIR.
      ...(['release5', 'release6', 'release7', 'release8', 'release9'].includes(suite) ? { TMPDIR: tmpdir() } : {}),
      ...(suite === 'release3' && process.env.RELEASE3_BROWSER === '1' ? { RELEASE3_BROWSER: '1' } : {}),
      DATABASE_URL: databaseUrl, AUTH_TEST_DATABASE_URL: databaseUrl }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const group = child.pid === undefined ? undefined : { pid: child.pid, cleanup: undefined }
  if (group) active.add(group)
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const closed = new Promise(resolve => child.once('close', resolve))
  let status
  let forced = false
  try {
    // Wait for exit, not close: a leaked descendant may still hold a pipe open.
    status = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', resolve)
    })
  } finally {
    if (group) {
      forced = await cleanGroup(group)
      active.delete(group)
    }
    await closed
  }
  if (forced) console.error(`${suite}: test-owned process group required forced termination.`)
  const passed = status === 0 && !forced
  console.log(`${suite}: ${passed ? 'PASS' : 'FAIL'} (${Math.round(performance.now() - start)} ms)`)
  // Keep diagnostics and Node warnings visible even when a suite passes.
  process.stdout.write(output.replaceAll(password, '[REDACTED]'))
  return passed
}

try {
  directory = await mkdtemp(join(tmpdir(), 'vd-functional-'))
  assert.ok(!interrupted, 'Functional runner interrupted before provisioning.')
  provisioning = true
  docker('run', '--pull=never', '-d', '--name', name, '--log-driver', 'none', '--tmpfs', '/var/lib/postgresql/data',
    '--label', `vivaderma.functional-run=${name}`, '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17')
  let ready = false
  for (let i = 0; i < 60 && !interrupted; i++) {
    const result = spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { env: dockerEnv, stdio: 'ignore' })
    if (result.status === 0) { ready = true; break }
    await delay(400)
  }
  assert.ok(ready, 'Disposable PostgreSQL did not become ready.')
  const host = docker('port', name, '5432/tcp')
  assert.match(host, /^127\.0\.0\.1:\d+$/)
  assert.notEqual(host, '127.0.0.1:5432')
  const url = `postgresql://postgres:${password}@${host}/`
  const migrated = spawnSync(join(project, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', join(project, 'backend/prisma.config.ts')], {
    cwd: directory, env: { ...cleanEnv, DATABASE_URL: url + 'functional_template' }, encoding: 'utf8',
  })
  assert.equal(migrated.status, 0, 'Disposable template migration failed.')
  console.log(`Functional suite order (${concurrency} concurrent worker${concurrency === 1 ? '' : 's'}${seed === undefined ? '' : `, seed ${seed}`}): ${order.join(', ')}`)
  const results = []
  let next = 0
  await Promise.allSettled(Array.from({ length: Math.min(concurrency, order.length) }, async () => {
    while (!interrupted && next < order.length) {
      const suite = order[next++]
      try { results.push(await run(suite, url)) }
      catch (error) { console.error(`${suite}: ${error.message}`); results.push(false) }
    }
  }))
  const passed = results.filter(Boolean).length
  console.log(`Functional suites: ${passed}/${order.length} passed`)
  if (interrupted || passed !== order.length) process.exitCode = 1
} finally {
  try {
    // Do not destroy a database or working directory while a test group may
    // still be using it. Failed group cleanup deliberately retains resources.
    await Promise.all([...active].map(cleanGroup))
    try {
      if (provisioning) {
        const owned = docker('ps', '-a', '--filter', `label=vivaderma.functional-run=${name}`, '--format', '{{.Names}}')
        assert.ok(!owned || owned === name, 'Unexpected functional runner container identity.')
        if (owned) docker('rm', '-f', name)
      }
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true })
    }
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}
