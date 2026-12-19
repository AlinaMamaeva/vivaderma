import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const startupMs = 4500
const identityHeader = 'x-vivaderma-test-instance'
const helper = fileURLToPath(import.meta.url)

function running(child) {
  return child.exitCode === null && child.signalCode === null
}

async function waitForExit(child, milliseconds) {
  if (!running(child)) return true
  const timer = new AbortController()
  let listener
  try {
    return await Promise.race([
      new Promise(resolve => { listener = () => resolve(true); child.once('exit', listener) }),
      delay(milliseconds, false, { signal: timer.signal }),
    ])
  } finally {
    timer.abort()
    child.removeListener('exit', listener)
  }
}

async function stopChild(child) {
  if (!child.pid || !running(child)) return
  child.kill('SIGTERM')
  if (await waitForExit(child, 5000)) return
  child.kill('SIGKILL')
  assert.ok(await waitForExit(child, 3000), 'Test photo backend did not terminate.')
  throw Error('Test photo backend required forced termination.')
}

function listenerMessage(child, instance, milliseconds) {
  return new Promise((resolve, reject) => {
    const finish = (error, value) => {
      clearTimeout(timer)
      child.off('message', onMessage)
      child.off('exit', onExit)
      child.off('error', onError)
      child.off('disconnect', onDisconnect)
      if (error) reject(error)
      else resolve(value)
    }
    const onMessage = message => {
      if (message?.event !== 'photo-listening' || message.pid !== child.pid || message.instance !== instance ||
          !Number.isInteger(message.port) || message.port < 1 || message.port > 65535) {
        finish(Error('Invalid test photo backend listener identity.'))
      } else finish(null, message.port)
    }
    const onExit = (code, signal) => finish(Error(`Test photo backend exited before binding (${code ?? signal}).`))
    const onError = () => finish(Error('Test photo backend failed to start.'))
    const onDisconnect = () => finish(Error('Test photo backend disconnected before binding.'))
    const timer = setTimeout(() => finish(Error('Test photo backend did not report its bound listener.')), milliseconds)
    child.on('message', onMessage)
    child.once('exit', onExit)
    child.once('error', onError)
    child.once('disconnect', onDisconnect)
  })
}

// The address must come from the owned child's IPC message. Even if its socket
// is later lost, a generic health response from a different listener cannot pass.
export async function waitForPhotoReadiness(child, { port, instance }, deadline = performance.now() + startupMs) {
  const base = `http://127.0.0.1:${port}/api`
  while (performance.now() < deadline) {
    assert.ok(running(child), 'Test photo backend exited before readiness.')
    const remaining = Math.max(1, Math.ceil(deadline - performance.now()))
    const response = await fetch(base + '/health', { signal: AbortSignal.timeout(remaining) }).catch(() => null)
    if (response) {
      const actual = response.headers.get(identityHeader)
      await response.body?.cancel()
      assert.equal(actual, instance, 'Test photo backend readiness identity mismatch.')
      assert.ok(running(child), 'Test photo backend exited during readiness.')
      if (response.ok) return base
    }
    await delay(150)
  }
  throw Error('Test photo backend health unavailable.')
}

export async function startPhotoBackend(env = process.env) {
  const database = new URL(env.DATABASE_URL)
  assert.ok(env.DATABASE_URL === env.AUTH_TEST_DATABASE_URL && database.hostname === '127.0.0.1' && database.port && database.port !== '5432',
    'Use a disposable loopback PostgreSQL database for the photo backend.')
  const instance = randomUUID()
  const deadline = performance.now() + startupMs
  const child = fork(helper, ['--photo-child', instance], {
    env: { ...env, BACKEND_HOST: '127.0.0.1' }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  try {
    const port = await listenerMessage(child, instance, Math.max(1, Math.ceil(deadline - performance.now())))
    const base = await waitForPhotoReadiness(child, { port, instance }, deadline)
    let stopping
    return { child, port, instance, base, stop: () => stopping ??= (async () => {
      assert.ok(running(child), 'Test photo backend exited prematurely.')
      await stopChild(child)
      assert.equal(child.exitCode, 0, 'Test photo backend did not stop cleanly.')
    })() }
  } catch (error) {
    await stopChild(child)
    throw error
  }
}

export async function photoBackendFetch(backend, url, options) {
  assert.ok(running(backend.child), 'Test photo backend exited before request.')
  assert.equal(new URL(url).origin, new URL(backend.base).origin, 'Request is outside the current test photo backend.')
  const response = await fetch(url, options)
  if (response.headers.get(identityHeader) !== backend.instance || !running(backend.child)) {
    await response.body?.cancel()
    throw Error('Test photo backend response identity mismatch or premature exit.')
  }
  return response
}

if (process.argv[2] === '--photo-child' && process.send) {
  // This test-only bootstrap preserves index.js, including its real workers
  // and shutdown path. Allow the OS to assign a port after config validation.
  const { environment } = await import('../../dist/config/environment.js')
  const { app } = await import('../../dist/app.js')
  environment.BACKEND_PORT = 0
  const instance = process.argv[3]
  const listen = app.listen
  app.listen = function (...args) {
    app.listen = listen
    const server = listen.apply(this, args)
    server.prependListener('request', (_req, res) => res.setHeader(identityHeader, instance))
    server.once('listening', () => {
      const address = server.address()
      process.send({ event: 'photo-listening', port: address.port, pid: process.pid, instance }, error => {
        if (error) process.exitCode = 1
        if (process.connected) process.disconnect()
      })
    })
    return server
  }
  await import('../../dist/index.js')
}
