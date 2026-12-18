import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { link, chmod, mkdir, mkdtemp, writeFile, rm, symlink, readFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import sharp from 'sharp'
import { localPrivateStore, photoKey, maxPhotoBytes } from '../dist/storage/private.js'
import { reconcile } from '../dist/storage/reconcile.js'

test('exclusive publication, path confinement, integrity and observational reconciliation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vd-private-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = localPrivateStore(root)
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#abc' } }).webp().toBuffer()
  const key = photoKey(image)
  const ref = { key, owner: randomUUID(), hash: null, linked: true }
  for (const invalid of ['../outside', '/tmp/private', key + '\n', 'x%2fy', 'x\\file']) {
    await assert.rejects(store.get(invalid))
    await assert.rejects(store.put(invalid, image))
  }
  const big = Buffer.alloc(maxPhotoBytes + 1)
  await assert.rejects(store.put(photoKey(big), big))
  const writes = await Promise.allSettled([store.put(key, image), store.put(key, image), reconcile(store, [ref])])
  assert.equal(writes.slice(0, 2).filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(writes[2].status, 'fulfilled')
  assert.ok((await store.get(key)).equals(image))
  assert.equal((await reconcile(store, [])).orphan, 1)
  const old = randomUUID() + '.webp'
  await writeFile(join(root, old), image, { mode: 0o600 })
  assert.ok((await store.get(old)).equals(image))
  await symlink(join(root, old), join(root, photoKey(image)))
  await symlink(root, join(root, 'alias'))
  await assert.rejects(localPrivateStore(join(root, 'alias')).get(key))
  await assert.rejects(localPrivateStore(root, root).get(key))
  await writeFile(join(root, '.test.upload'), image)
  await rename(join(root, key), join(root, '.test.delete'))
  const result = await reconcile(store, [ref])
  assert.equal(result.missing, 1)
  assert.equal(result.interrupted, 2)
  assert.equal(result.invalid, 2)
  assert.ok((await readFile(join(root, '.test.delete'))).equals(image))
  await writeFile(join(root, key), Buffer.from('invalid'), { mode: 0o600 })
  await assert.rejects(store.get(key))
  assert.equal((await reconcile(store, [ref])).corrupt, 1)
})

test('canonical keys, directory identity and immutable shared references', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vd-identity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const photos = join(root, 'photos')
  await mkdir(photos, { mode: 0o700 })
  const store = localPrivateStore(photos)
  const bytes = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#ccd' } }).webp().toBuffer()
  const key = photoKey(bytes)
  assert.equal(key.length, 64)
  assert.equal(Buffer.from(key, 'base64url').length, 48)
  assert.notEqual(photoKey(bytes), key)
  await store.put(key, bytes)
  await assert.rejects(store.put(key, bytes))
  const path = join(photos, key)
  await chmod(path, 0o644)
  await assert.rejects(store.get(key))
  await chmod(path, 0o600)
  await link(path, join(root, 'alias'))
  await assert.rejects(store.get(key))
  await rm(join(root, 'alias'))
  const ref = { key, owner: randomUUID(), hash: null, linked: true }
  const other = { ...ref, owner: randomUUID() }
  assert.ok((await reconcile(store, [ref, other])).invalid)
  assert.ok((await reconcile(store, [{ ...ref, linked: false }])).invalid)
  await Promise.all([reconcile(store, [ref, ref]), reconcile(store, []), store.get(key)])
  assert.ok((await readFile(path)).equals(bytes))
  assert.equal('remove' in store, false)
  await rename(photos, join(root, 'moved'))
  await mkdir(photos, { mode: 0o700 })
  await assert.rejects(store.put(photoKey(bytes), bytes))
  await assert.rejects(store.list())
})

test('reader-first mode rejects uploads until explicit activation', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'vd-reader-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const source = `
    const { patientPhotoStorage } = await import(${JSON.stringify(resolve('backend/dist/storage/patient-photos.js'))})
    const { photoKey } = await import(${JSON.stringify(resolve('backend/dist/storage/private.js'))})
    const bytes = Buffer.from('fixture')
    try { await patientPhotoStorage.put(photoKey(bytes), bytes); process.exit(2) }
    catch (error) { if (error.code !== 'PHOTO_WRITES_PAUSED') process.exit(3) }
  `
  const env = { PATH: process.env.PATH, DATABASE_URL: 'postgresql://127.0.0.1:1/unused' }
  const probe = settings => spawnSync(process.execPath, ['--input-type=module', '-e', source], { cwd, env: settings })
  assert.equal(probe(env).status, 0)
  assert.equal(probe({ ...env, PRIVATE_PHOTO_WRITES: 'invalid' }).status, 1)
})

test('isolated PostgreSQL photo workflows and encrypted recovery', async t => {
  // Launch from a private cwd with no backend/.env or development storage.
  const cwd = await mkdtemp(join(tmpdir(), 'vd-h4-api-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(join(cwd, 'backend'))
  await symlink(resolve('backend/dist'), join(cwd, 'backend/dist'))
  const name = 'vd-h4-' + randomBytes(8).toString('hex')
  const password = randomBytes(32).toString('hex')
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' }
  function docker(...args) {
    const r = spawnSync('docker', args, { env: { ...env, POSTGRES_PASSWORD: password, POSTGRES_DB: 'h4_probe' } })
    assert.equal(r.status, 0, 'Isolated database command failed')
    return r.stdout.toString().trim()
  }
  const id = docker('run', '--pull=never', '-d', '--name', name, '--log-driver', 'none', '--tmpfs',
    '/var/lib/postgresql/data', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17')
  t.after(() => docker('rm', '-f', id))
  for (let i = 0; i < 60; i++) {
    try { docker('exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'); break }
    catch { await wait(500) }
  }
  const host = docker('port', name, '5432/tcp')
  assert.ok(/^127\.0\.0\.1:\d+$/.test(host) && host !== '127.0.0.1:5432')
  const url = 'postgresql://postgres:' + password + '@' + host + '/h4_probe'
  Object.assign(env, { DATABASE_URL: url, AUTH_TEST_DATABASE_URL: url, H4_CONTAINER: name })
  const migration = spawnSync(resolve('node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', resolve('backend/prisma.config.ts')], { env, cwd })
  assert.equal(migration.status, 0, 'Fresh migration failed')
  const r = spawnSync(process.execPath, ['--test', resolve('backend/test/photos.test.mjs')], { env, cwd, encoding: 'utf8', timeout: 120000 })
  const output = r.stdout + r.stderr
  if (r.status) t.diagnostic(output.match(/[a-z-]+\.mjs:\d+/g)?.join(' ') ?? 'isolated process failed')
  assert.equal(r.status, 0)
  for (const metric of output.match(/(backup|drill|recover) [0-9]+ ms/g) ?? []) t.diagnostic(metric)
  assert.ok(!output.includes(password))
})
