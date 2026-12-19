// Offline local operator tool. Never start the API or workers here.
import { spawn, execFileSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash, hkdfSync } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { canonical, localPrivateStore, digest, maxPhotoBytes, validKey } from '../dist/storage/private.js'
import { reconcile } from '../dist/storage/reconcile.js'
import { createReceiptSigner, verifiedReceipt } from '../dist/operations/backup-receipt.js'

process.umask(0o077)
const project = fileURLToPath(new URL('../../', import.meta.url))
const [, , command = 'check', container, folder, snapshot] = process.argv
const overlap = (a, b) => a === b || a.startsWith(b + sep) || b.startsWith(a + sep)
const check = condition => { if (!condition) throw Error('Safety check failed') }
const docker = (...args) => execFileSync('docker', args, {
  stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 ** 2, encoding: 'utf8',
}).trim()
function source(name, ...args) {
  check(/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(name))
  return ['exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', name, 'sh', '-c',
    'exec "$@" -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}"', 'sh', ...args]
}
function query(name, sql) {
  return docker(...source(name, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-c', sql))
}
function refs(name) {
  const rows = query(name, `
    SELECT json_build_object('key',p.storage_key,'owner',p.patient_profile_id,'id',p.id,'status',p.status,
      'identity',profile.user_id,'verified',v.verified_at IS NOT NULL AND v.linked_user_id=profile.user_id,
      'hash',NULL,
      'linked',NOT EXISTS (SELECT 1 FROM patient_photo_submissions s
        WHERE s.storage_key=p.storage_key AND s.timeline_photo_id IS DISTINCT FROM p.id))
    FROM patient_photos p JOIN patient_profiles profile ON profile.id=p.patient_profile_id
    LEFT JOIN messaging_verifications v ON v.patient_profile_id=profile.id
    UNION ALL
    SELECT json_build_object('key',s.storage_key,'owner',s.patient_profile_id,'id',s.id,'submitter',s.submitted_by_id,
      'identity',profile.user_id,'verified',v.verified_at IS NOT NULL AND v.linked_user_id=profile.user_id,
      'hash',s.image_hash,
      'linked',s.timeline_photo_id IS NULL OR EXISTS (SELECT 1 FROM patient_photos p
        WHERE p.id=s.timeline_photo_id AND p.storage_key=s.storage_key AND p.patient_profile_id=s.patient_profile_id))
    FROM patient_photo_submissions s JOIN patient_profiles profile ON profile.id=s.patient_profile_id
    LEFT JOIN messaging_verifications v ON v.patient_profile_id=profile.id`)
  return rows ? rows.split('\n').sort().map(line => JSON.parse(line)) : []
}
const fingerprint = values => digest(Buffer.from(JSON.stringify(values)))
const clean = counts => !counts.missing && !counts.corrupt && !counts.invalid && !counts.interrupted
const store = path => localPrivateStore(path, process.env.TREATMENT_IMAGE_DIR || 'data/treatment-images',
  process.env.PRODUCT_IMAGE_DIR || 'data/product-images')

async function privatePath(path, directory) {
  check(isAbsolute(path) && await realpath(path) === path && !path.startsWith(project))
  const info = await lstat(path)
  check(info.uid === process.getuid() && !(info.mode & 0o077))
  check(directory ? info.isDirectory() : info.isFile() && info.nlink === 1)
}
async function read(path, limit) {
  const file = await open(path, constants.O_NOFOLLOW | constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.size > 0 && stat.size <= limit && stat.nlink === 1 &&
      stat.uid === process.getuid() && !(stat.mode & 0o077))
    const data = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
      check(bytesRead > 0)
      offset += bytesRead
    }
    check((await file.stat()).size === stat.size)
    return data
  } finally { await file.close() }
}
async function readRootKey() {
  const path = process.env.H4_KEY_FILE
  await privatePath(path, false)
  const hex = (await read(path, 65)).toString().trim()
  check(/^[0-9a-f]{64}$/.test(hex) && hex !== process.env.ADMIN_MFA_KEY?.toLowerCase() && hex !== process.env.AUTH_JWT_SECRET?.toLowerCase())
  const rootKey = Buffer.from(hex, 'hex')
  check(!rootKey.equals(Buffer.alloc(32)))
  return rootKey
}
async function cryptoContext(rootKey) {
  const keyId = digest(rootKey)
  const keySet = process.env.H4_KEYSET_ID
  check(/^[a-zA-Z0-9_-]{1,48}$/.test(keySet || ''))
  const identity = command === 'backup' ? randomBytes(32) : await read(join(snapshot, 'identity'), 32)
  check(identity.length === 32)
  const setId = identity.toString('hex')
  const key = hkdfSync('sha256', rootKey, identity, 'VivaDerma/H4/v2', 32)
  const nonces = new Set()
  function aad(label, iv) {
    const encoded = iv.toString('hex')
    check(iv.length === 12 && !nonces.has(encoded))
    nonces.add(encoded)
    return Buffer.from(JSON.stringify(['H4', 2, setId, keyId, keySet, label]))
  }
  function encrypt(label) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(aad(label, iv))
    return { cipher, iv }
  }
  function decrypt(label, iv, tag) {
    check(tag.length === 16)
    const stream = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    stream.setAAD(aad(label, iv))
    stream.setAuthTag(tag)
    return stream
  }
  async function seal(label, bytes) {
    const { cipher, iv } = encrypt(label)
    const data = Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()])
    await writeFile(join(snapshot, label), data, { flag: 'wx', mode: 0o600, flush: true })
  }
  async function unseal(label, limit) {
    const data = await read(join(snapshot, label), limit + 28)
    check(data.length >= 28)
    const stream = decrypt(label, data.subarray(0, 12), data.subarray(-16))
    return Buffer.concat([stream.update(data.subarray(12, -16)), stream.final()])
  }
  return { encrypt, decrypt, seal, unseal, keyId, setId, identity }
}

async function transfer(child, streams) {
  const exit = new Promise((ok, fail) => {
    child.once('error', fail)
    child.once('close', code => code === 0 ? ok() : fail(Error('Database operation failed')))
  })
  try { await Promise.all([exit, pipeline(...streams)]) }
  catch (error) { child.kill(); throw error }
}
async function backup(ctx) {
  check(process.env.H4_WRITERS_STOPPED === 'yes')
  const keySet = process.env.H4_KEYSET_ID
  check(/^[a-zA-Z0-9_-]{1,48}$/.test(keySet || ''))
  const idle = () => check(query(container, "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'") === '0')
  idle()
  const initial = refs(container)
  const photos = store(folder)
  check(!snapshot.startsWith((await realpath(folder)) + sep))
  check(!process.env.H4_KEY_FILE.startsWith((await realpath(folder)) + sep))
  await mkdir(snapshot, { mode: 0o700 })
  await writeFile(join(snapshot, 'identity'), ctx.identity, { flag: 'wx', flush: true })
  const { cipher, iv } = ctx.encrypt('database')
  const hash = createHash('sha256')
  cipher.on('data', bytes => hash.update(bytes))
  const child = spawn('docker', source(container, 'pg_dump', '-Fc'), { stdio: ['ignore', 'pipe', 'ignore'] })
  await transfer(child, [child.stdout, cipher, createWriteStream(join(snapshot, 'database'), { flags: 'wx', flush: true })])
  const objects = []
  const counts = await reconcile(photos, initial, async (key, bytes, sha256) => {
    const label = randomUUID()
    await ctx.seal(label, bytes)
    objects.push({ key, label, sha256, size: bytes.length })
  })
  idle()
  check(clean(counts) && fingerprint(initial) === fingerprint(refs(container)))
  check(fingerprint(objects.map(o => o.key).sort()) === fingerprint((await photos.list()).sort()))
  // Authenticated manifest is the completion marker. Incomplete sets are never reused.
  const metadata = Buffer.from(JSON.stringify({
    version: 2, setId: ctx.setId, keyId: ctx.keyId, keySet, storage: 'private-webp-v1', references: fingerprint(initial),
    objects, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), database: hash.digest('hex'),
  }))
  check(metadata.length <= 64 * 1024 ** 2)
  await ctx.seal('manifest', metadata)
  console.log(JSON.stringify(counts))
}

async function drill(ctx) {
  await privatePath(snapshot, true)
  const manifest = JSON.parse((await ctx.unseal('manifest', 64 * 1024 ** 2)).toString())
  const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
  check(Array.isArray(manifest.objects) && isHash(manifest.references) && isHash(manifest.database) &&
    typeof manifest.iv === 'string' && /^[0-9a-f]{24}$/.test(manifest.iv) &&
    typeof manifest.tag === 'string' && /^[0-9a-f]{32}$/.test(manifest.tag))
  const labels = new Set()
  const keys = new Set()
  for (const obj of manifest.objects) {
    check(validKey(obj.key) && isHash(obj.sha256) && Number.isSafeInteger(obj.size) &&
      obj.size > 0 && obj.size <= maxPhotoBytes && typeof obj.label === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(obj.label) &&
      !labels.has(obj.label) && !keys.has(obj.key))
    labels.add(obj.label)
    keys.add(obj.key)
  }
  check(manifest.version === 2 && manifest.setId === ctx.setId && manifest.storage === 'private-webp-v1' && manifest.keyId === ctx.keyId &&
    manifest.keySet === process.env.H4_KEYSET_ID)
  const work = await mkdtemp(join(dirname(snapshot), '.drill-'))
  let id
  const partial = []
  try {
    const dir = join(work, 'photos')
    await mkdir(dir, { mode: 0o700 })
    for (const object of manifest.objects) {
      check(validKey(object.key) && /^[a-f0-9-]{36}$/.test(object.label))
      const bytes = await ctx.unseal(object.label, maxPhotoBytes)
      check(bytes.length === object.size && digest(bytes) === object.sha256)
      await writeFile(join(dir, object.key), bytes, { flag: 'wx' })
    }
    const file = await open(join(snapshot, 'database'), constants.O_NOFOLLOW | constants.O_RDONLY | constants.O_NONBLOCK)
    const archive = join(work, 'verified.dump')
    try {
      const info = await file.stat()
      check(info.isFile() && info.nlink === 1 && info.uid === process.getuid() && !(info.mode & 0o077))
      const hash = createHash('sha256')
      const input = file.createReadStream()
      input.on('data', chunk => hash.update(chunk))
      const decrypt = ctx.decrypt('database', Buffer.from(manifest.iv, 'hex'), Buffer.from(manifest.tag, 'hex'))
      await pipeline(input, decrypt, createWriteStream(archive, { flags: 'wx' }))
      check(hash.digest('hex') === manifest.database)
    } finally { await file.close() }
    // No user-supplied target, network, persistent mount or application process.
    id = docker('run', '--pull=never', '--rm', '-d', '--network', 'none', '--log-driver', 'none',
      '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
      'postgres:17', 'postgres', '-c', 'listen_addresses=')
    check(/^[a-f0-9]{64}$/.test(id))
    for (let i = 0; i < 90; i++) {
      try {
        docker('exec', id, 'sh', '-c', 'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres')
        break
      } catch { await wait(500) }
    }
    const proc = spawn('docker', ['exec', '-i', id, 'pg_restore', '-U', 'postgres', '-d', 'postgres',
      '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl'], { stdio: ['pipe', 'ignore', 'ignore'] })
    const dump = await open(archive, 'r')
    try { await transfer(proc, [dump.createReadStream(), proc.stdin]) } finally { await dump.close() }
    const restored = refs(id)
    check(fingerprint(restored) === manifest.references)
    const counts = await reconcile(store(dir), restored)
    check(clean(counts) && counts.objects === manifest.objects.length)
    if (command === 'recover') {
      // Export only after a full isolated restore. Never overwrite or attach a running service.
      const out = process.env.H4_RECOVERY_DIR
      check(isAbsolute(out) && resolve(out) === out && !out.startsWith(snapshot + sep))
      await privatePath(dirname(out), true)
      await mkdir(out, { mode: 0o700 })
      await mkdir(join(out, 'photos'), { mode: 0o700 })
      for (const { key } of manifest.objects) {
        const destination = join(out, 'photos', key)
        await copyFile(join(dir, key), destination, constants.COPYFILE_EXCL)
        partial.push(destination)
      }
      await copyFile(archive, join(out, 'verified.dump'), constants.COPYFILE_EXCL)
      partial.push(join(out, 'verified.dump'))
      await writeFile(join(out, 'COMPLETE'), 'Verified offline export\n', { flag: 'wx', flush: true })
      partial.length = 0
    }
    console.log(JSON.stringify(counts))
  } finally {
    try { if (id) docker('rm', '-f', id) }
    finally {
      // Only files created by this invocation. Never recurse through an operator-specified export.
      try {
        for (const file of partial) await rm(file, { force: true })
      } finally { await rm(work, { recursive: true, force: true }) }
    }
  }
}

async function receiptFor(rootKey, roots) {
  const path = process.env.H4_OPERATIONS_RECEIPT_FILE
  if (!path) return undefined
  check(isAbsolute(path) && resolve(path) === path && !path.startsWith(project) &&
    !overlap(path, snapshot) && !overlap(path, process.env.H4_KEY_FILE) && roots.every(root => !overlap(path, root)))
  if (process.env.H4_RECOVERY_DIR) check(!overlap(path, process.env.H4_RECOVERY_DIR))
  await privatePath(dirname(path), true)
  const signer = createReceiptSigner(rootKey)
  const lockPath = path + '.lock'
  const lock = await open(lockPath, 'wx', 0o600)
  let previous
  try {
    try { await privatePath(path, false); previous = verifiedReceipt(JSON.parse(await read(path, 2048)), signer.publicKey); check(previous) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    async function write(value) {
      const temp = path + '.' + randomUUID() + '.tmp'
      try { await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true }); await rename(temp, path) }
      finally { await rm(temp, { force: true }) }
    }
    const generation = async ctx => fingerprint([ctx.setId, digest(await read(join(snapshot, 'manifest'), 64 * 1024 ** 2 + 28))])
    return {
      async beforeDrill() {
        check(previous)
        // Invalidate the last recovery indication before any new attempt.
        // A failed, corrupt, mismatched, interrupted or unauthenticated drill
        // cannot leave the latest receipt claiming this attempt succeeded.
        await write({ version: 1, backup: previous.backup, recovery: null })
      },
      async checkGeneration(ctx) { check(await generation(ctx) === previous.backup.generation) },
      async completed(ctx) {
        const id = await generation(ctx)
        if (command === 'backup') await write({ version: 1, backup: signer.attest('backup', id), recovery: null })
        else {
          check(previous && previous.backup.generation === id)
          await write({ version: 1, backup: previous.backup, recovery: signer.attest('recovery', id) })
        }
      },
      async close() { await lock.close(); await rm(lockPath) },
    }
  } catch (error) { await lock.close(); await rm(lockPath); throw error }
}

async function main() {
  const start = performance.now()
  check(process.cwd() + sep === project)
  if (command === 'receipt-key') { console.log(createReceiptSigner(await readRootKey()).publicKey); return }
  if (command === 'backup' || command === 'check') check(isAbsolute(folder))
  if (command === 'check') {
    const counts = await reconcile(store(folder), refs(container))
    console.log(JSON.stringify(counts))
    if (!clean(counts) || counts.orphan) process.exitCode = 2
    return
  }
  check(isAbsolute(snapshot) && resolve(snapshot) === snapshot && !snapshot.startsWith(project))
  // Require an explicit active tree even for drills. Do not infer an empty path on a recovery host.
  const active = process.env.H4_ACTIVE_ROOT
  check(isAbsolute(active) && await canonical(active) === active && active !== sep)
  if (command === 'backup') check(await realpath(folder) === active)
  const roots = [active, await canonical(resolve(process.env.TREATMENT_IMAGE_DIR || 'data/treatment-images')),
    await canonical(resolve(process.env.PRODUCT_IMAGE_DIR || 'data/product-images'))]
  for (const root of roots) {
    check(!overlap(snapshot, root) && !overlap(process.env.H4_KEY_FILE, root))
    if (command === 'recover') check(!overlap(process.env.H4_RECOVERY_DIR, root))
  }
  check(!overlap(process.env.H4_KEY_FILE, snapshot))
  if (command === 'recover') {
    const out = process.env.H4_RECOVERY_DIR
    check(isAbsolute(out) && resolve(out) === out && !overlap(out, snapshot) &&
      !overlap(out, process.env.H4_KEY_FILE) && !out.startsWith(project))
    await privatePath(dirname(out), true)
    await lstat(out).then(() => check(false), err => check(err.code === 'ENOENT'))
  }
  await privatePath(dirname(snapshot), true)
  const rootKey = await readRootKey()
  const receipt = await receiptFor(rootKey, roots)
  try {
    if (command !== 'backup') { await receipt?.beforeDrill(); await privatePath(snapshot, true) }
    const ctx = await cryptoContext(rootKey)
    if (command === 'backup') await backup(ctx)
    else if (['drill', 'recover'].includes(command) && container === '-' && folder === '-') {
      await receipt?.checkGeneration(ctx)
      await drill(ctx)
    } else throw Error()
    await receipt?.completed(ctx)
  } finally { await receipt?.close() }
  console.log(JSON.stringify({ operation: command, elapsedMs: Math.round(performance.now() - start) }))
}
main().catch(() => { console.error('Private storage operation failed. Stop and investigate securely.'); process.exitCode = 1 })
