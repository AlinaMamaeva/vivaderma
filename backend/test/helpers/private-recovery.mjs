import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdir, readdir, symlink, mkdtemp, readFile, writeFile, realpath, rename, rm, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export async function verifyRecovery({ prisma, directory, request, stop, admin, adminId, owner, other,
  adminContent, content, id, upload, form, png, emails, password, draft, adminRecord, ownImage, sharedId, submissionId }) {
  const project = fileURLToPath(new URL('../../../', import.meta.url))
  const db = new URL(process.env.AUTH_TEST_DATABASE_URL)
  const container = process.env.H4_CONTAINER
  assert.ok(/^vd-h4-[a-f0-9]{16}$/.test(container) && db.hostname === '127.0.0.1' &&
    db.port && db.port !== '5432' && db.pathname === '/h4_probe')
  const port = spawnSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' })
  assert.ok(port.status === 0 && port.stdout.trim() === db.host && db.href === process.env.DATABASE_URL)
  const role = role => prisma.staffAccess.update({ where: { userId: adminId }, data: { role }, select: { active: true } })
  for (const [name, status] of [['RECEPTIONIST', 403], ['SHOP_MANAGER', 403], ['CLINICIAN', 200], ['OWNER', 200]]) {
    await role(name)
    for (const url of [adminContent, adminRecord + '/content']) {
      const response = await request(url, { cookie: admin })
      assert.equal(response.status, status)
      assert.match(response.headers.get('cache-control'), /no-store/)
    }
  }
  const { storageKey } = await prisma.patientPhoto.findUniqueOrThrow({ where: { id }, select: { storageKey: true } })
  const path = join(directory, storageKey)
  const original = await readFile(path)
  assert.equal((await request('/account/photos/' + storageKey + '/content', { cookie: owner })).status, 400)
  assert.equal((await request(content, { cookie: other })).status, 404)
  assert.ok(await prisma.accessEvent.count({ where: { action: 'READ_OWN_PHOTO', target: id, outcome: 'SUCCESS' } }))
  const before = await prisma.patientPhoto.count()
  const same = await Promise.all([upload(form(png, { description: 'Concurrent' })),
    upload(form(png, { description: 'Concurrent' }))])
  assert.ok(same.every(r => r.status === 201))
  const replies = await Promise.all(same.map(r => r.json()))
  assert.equal(replies[0].id, replies[1].id)
  await chmod(directory, 0o755)
  try { assert.equal((await upload(form(png, { description: 'Storage failure' }))).status, 500) }
  finally { await chmod(directory, 0o700) }
  assert.equal(await prisma.patientPhoto.count(), before + 1)
  const { uploadPhoto } = await import('../../dist/services/patient-photos.js')
  const { patientProfileId } = await prisma.patientPhoto.findUniqueOrThrow({ where: { id }, select: { patientProfileId: true } })
  const shared = await prisma.patientPhoto.findUniqueOrThrow({ where: { id: sharedId }, select: { storageKey: true } })
  const sharedFile = join(directory, shared.storageKey)
  const sharedBytes = await readFile(sharedFile)
  const sharedUrl = '/account/photos/' + sharedId + '/content'
  const sharedReads = () => Promise.all([ownImage, sharedUrl].map(async url => {
    const response = await request(url, { cookie: owner })
    assert.equal(response.status, 200)
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(sharedBytes))
  }))
  await sharedReads()
  // A manual removal of either shared reference must never be assumed safe.
  await assert.rejects(prisma.patientPhoto.delete({ where: { id: sharedId } }), e => e.code === 'P2003')
  await sharedReads()
  await prisma.$executeRawUnsafe('ALTER TABLE "AccessEvent" RENAME TO audit_unavailable')
  try {
    for (const [url, cookie] of [[content, owner], [adminContent, admin], [ownImage, owner], [adminRecord + '/content', admin]]) {
      const response = await request(url, { cookie })
      assert.equal(response.status, 500)
      const message = await response.text()
      assert.ok(!message.includes(storageKey) && !message.includes(directory) && !message.includes('RIFF'))
    }
  } finally { await prisma.$executeRawUnsafe('ALTER TABLE audit_unavailable RENAME TO "AccessEvent"') }

  // Hold only the final patient audit insert, after file verification, on a separate connection.
  await prisma.$executeRawUnsafe(`CREATE FUNCTION hold_photo() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.outcome='AUTHORIZED' AND NEW.resource='private_image' THEN
    PERFORM pg_advisory_xact_lock(94127); END IF; RETURN NEW; END $$`)
  await prisma.$executeRawUnsafe('CREATE TRIGGER hold_photo BEFORE INSERT ON "AccessEvent" FOR EACH ROW EXECUTE FUNCTION hold_photo()')
  async function race(change) {
    let pending
    await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(94127)')
      pending = request(content, { cookie: owner })
      for (let i = 0; i < 100; i++) {
        if ((await tx.$queryRawUnsafe("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=94127 AND NOT granted")).length) {
          await change(tx)
          return
        }
        await wait(15)
      }
      assert.fail('No authorization barrier')
    })
    return pending
  }
  const row = await prisma.patientPhoto.findUniqueOrThrow({ where: { id }, select: { publishedAt: true } })
  const response = await race(tx => tx.patientPhoto.update({ where: { id }, data: { status: 'DRAFT', publishedAt: null } }))
  assert.equal(response.status, 404)
  await prisma.patientPhoto.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: row.publishedAt } })
  const link = await prisma.patientProfile.findUniqueOrThrow({ where: { id: patientProfileId }, select: { userId: true, fullName: true, email: true } })
  const detached = await race(tx => tx.patientProfile.update({ where: { id: patientProfileId }, data: { userId: null, fullName: 'Detached Fixture', email: emails[1] } }))
  assert.equal(detached.status, 404)
  assert.equal((await request(ownImage, { cookie: owner })).status, 403)
  await prisma.patientProfile.update({ where: { id: patientProfileId }, data: link })
  const inFlight = await race(() => rename(path, path + '.moved'))
  assert.equal(inFlight.status, 200)
  assert.ok(Buffer.from(await inFlight.arrayBuffer()).equals(original))
  await rename(path + '.moved', path)
  // Hold image work at the audit boundary, abort every client, then verify capacity recovers.
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(94127)')
    const abort = new AbortController()
    const pending = Array.from({ length: 4 }, () =>
      request(content, { cookie: owner, signal: abort.signal }).then(r => r.status, e => e.name))
    try {
      for (let i = 0; i < 100; i++) {
        const locks = await tx.$queryRawUnsafe("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=94127 AND NOT granted")
        if (locks.length === 4) break
        await wait(15)
      }
      assert.equal((await request(content, { cookie: owner })).status, 503)
    } finally { abort.abort() }
    assert.ok((await Promise.all(pending)).every(result => result === 'AbortError'))
  })
  await wait(200)
  await sharedReads()
  await prisma.$executeRawUnsafe('DROP TRIGGER hold_photo ON "AccessEvent"')
  await prisma.$executeRawUnsafe('DROP FUNCTION hold_photo()')
  await assert.rejects(uploadPhoto(patientProfileId, randomUUID(), {
    photoDate: '2026-12-01', type: 'PROGRESS', angle: 'FRONT', visitRecordId: null, description: null,
  }, png), e => e.code === 'P2003')
  assert.equal(await prisma.patientPhoto.count(), before + 1)
  await writeFile(path, Buffer.from('corrupt'))
  assert.equal((await request(content, { cookie: owner })).status, 500)
  await writeFile(path, original)
  await rename(path, path + '.absent')
  assert.equal((await request(content, { cookie: owner })).status, 404)
  await rename(path + '.absent', path)
  await prisma.authSession.updateMany({ where: { userId: adminId }, data: { activityAt: new Date(0) } })
  assert.equal((await request(adminContent, { cookie: admin })).status, 401)
  await prisma.authSession.deleteMany({ where: { userId: adminId } })
  assert.equal((await request(adminContent, { cookie: admin })).status, 401)
  await stop()
  await prisma.$disconnect()

  const base = await realpath(await mkdtemp(join(tmpdir(), 'vd-drill-')))
  try {
    const key = join(base, 'key')
    let snapshot = join(base, 'set')
    const env = { HOME: process.env.HOME, PATH: process.env.PATH, H4_KEYSET_ID: 'fictional',
      H4_ACTIVE_ROOT: await realpath(directory), H4_KEY_FILE: key, H4_WRITERS_STOPPED: 'yes' }
    const secret = randomBytes(32).toString('hex')
    await writeFile(key, secret, { mode: 0o600 })
    const invoke = (command, status = 0) => {
      const args = ['recover', 'drill'].includes(command) ? ['-', '-'] : [container, directory]
      const result = spawnSync(process.execPath, ['backend/scripts/private-storage.mjs', command, ...args, snapshot],
        { cwd: project, env, encoding: 'utf8', timeout: 60000 })
      assert.ok(![secret, storageKey, 'example.test', directory].some(marker => (result.stdout + result.stderr).includes(marker)))
      assert.equal(result.status, status, command)
      if (status === 0) {
        const summary = JSON.parse(result.stdout.trim().split('\n').at(-1))
        if (command === 'check') {
          assert.equal(summary.objects, 5)
          assert.equal(summary.currentFormat, 5)
          assert.equal(summary.references, 6)
        }
        else console.log(command + ' ' + summary.elapsedMs + ' ms')
      }
    }
    invoke('check')
    const receiptPath=join(base,'receipt.json')
    const publicResult=spawnSync(process.execPath,['backend/scripts/private-storage.mjs','receipt-key'],{cwd:project,env,encoding:'utf8'})
    assert.equal(publicResult.status,0);const publicKey=publicResult.stdout.trim()
    const {verifiedReceipt}=await import('../../dist/operations/backup-receipt.js')
    const checkReceipt=async()=>verifiedReceipt(JSON.parse(await readFile(receiptPath,'utf8')),publicKey)
    env.H4_OPERATIONS_RECEIPT_FILE=receiptPath
    invoke('backup')
    assert.equal((await checkReceipt()).recovery,null)
    invoke('backup', 1)
    invoke('drill')
    assert.ok((await checkReceipt()).recovery)
    const originalDb=await readFile(join(snapshot,'database'));const corrupt=Buffer.from(originalDb);corrupt[0]^=1
    await writeFile(join(snapshot,'database'),corrupt)
    try { invoke('drill',1);assert.equal((await checkReceipt()).recovery,null) }
    finally { await writeFile(join(snapshot,'database'),originalDb) }
    invoke('drill');assert.ok((await checkReceipt()).recovery)
    delete env.H4_OPERATIONS_RECEIPT_FILE
    const first = snapshot
    snapshot = join(base, 'second')
    invoke('backup')
    const second = snapshot
    snapshot = first
    const component = (await readdir(first)).find(f => f.length === 36)
    const alternate = (await readdir(second)).find(f => f.length === 36)
    async function rejectSwap(name, substitute) {
      const item = join(first, name)
      const saved = await readFile(item)
      await writeFile(item, substitute)
      try { invoke('drill', 1) } finally { await writeFile(item, saved) }
    }
    for (const name of ['identity', 'manifest', 'database', component]) {
      await rejectSwap(name, await readFile(join(second, name === component ? alternate : name)))
      const bytes = await readFile(join(first, name))
      await rejectSwap(name, bytes.subarray(0, bytes.length - 1))
      bytes[bytes.length - 1] ^= 1
      await rejectSwap(name, bytes)
    }
    env.H4_KEYSET_ID = 'wrong-set'
    invoke('drill', 1)
    env.H4_KEYSET_ID = 'fictional'
    await symlink(base, join(base, 'alias'))
    for (const out of [join(base, 'alias', 'bad'), join(env.H4_ACTIVE_ROOT, 'bad'), join(first, 'bad')]) {
      env.H4_RECOVERY_DIR = out
      invoke('recover', 1)
    }
    env.H4_RECOVERY_DIR = join(base, 'offline')
    invoke('recover')
    invoke('recover', 1)
    const docker = (args, input) => {
      const r = spawnSync('docker', ['exec', '-i', container, ...args], { input })
      assert.equal(r.status, 0)
      return r.stdout
    }
    docker(['createdb', '-U', 'postgres', 'h4_restored'])
    docker(['pg_restore', '--exit-on-error', '--single-transaction', '-U', 'postgres', '-d', 'h4_restored'],
      await readFile(join(env.H4_RECOVERY_DIR, 'verified.dump')))
    db.pathname = '/h4_restored'
    const check = spawnSync(process.execPath, [join(project, 'backend/test/helpers/restored-access.mjs')], {
      env: { PATH: process.env.PATH, HOME: base, NODE_ENV: 'test', DATABASE_URL: db.href,
        AUTH_JWT_SECRET: randomBytes(32).toString('hex'), PATIENT_PHOTO_DIR: join(env.H4_RECOVERY_DIR, 'photos'),
        CORS_ORIGINS: 'https://vivaderma.example.test' },
      input: JSON.stringify({ emails, password, content, draft }), timeout: 20000,
    })
    assert.equal(check.status, 0, 'Restored access policies')
    await writeFile(key, randomBytes(32).toString('hex'))
    invoke('drill', 1)
    await rm(key)
    invoke('drill', 1)
    await writeFile(key, secret, { mode: 0o600 })
    const archive = join(snapshot, 'database')
    const bytes = await readFile(archive)
    bytes[0] ^= 1
    await writeFile(archive, bytes)
    invoke('drill', 1)

    const crashDir = join(base, 'crash')
    await mkdir(crashDir, { mode: 0o700 })
    const { localPrivateStore } = await import('../../dist/storage/private.js')
    const { reconcile } = await import('../../dist/storage/reconcile.js')
    const store = localPrivateStore(crashDir)
    for (const mode of ['before', 'partial', 'full', 'sync', 'dirsync', 'published', 'lost', 'retry']) {
      const result = spawnSync(process.execPath, [join(project, 'backend/test/helpers/photo-faults.mjs')], {
        env: { NODE_ENV: 'test', PATH: process.env.PATH, HOME: process.env.HOME,
          DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, H4_CONTAINER: container,
          PATIENT_PHOTO_DIR: crashDir, PRIVATE_PHOTO_WRITES: 'integrity-v1' },
        input: JSON.stringify({ mode, adminId, patientProfileId }), timeout: 15000,
      })
      if (['before', 'partial', 'published', 'lost'].includes(mode)) assert.equal(result.signal, 'SIGKILL', mode)
      else assert.equal(result.status, 0, mode)
      const rows = await prisma.patientPhoto.findMany({ where: { patientProfileId, description: 'Crash fixture' },
        select: { storageKey: true } })
      assert.equal(rows.length, ['lost', 'retry'].includes(mode) ? 1 : 0, mode)
      const scan = await reconcile(store, rows.map(row => ({ key: row.storageKey, linked: true, owner: patientProfileId, hash: null })))
      assert.equal(scan.missing + scan.corrupt + scan.invalid, 0, mode)
      assert.equal(scan.interrupted, mode === 'before' ? 0 : 1, mode)
      assert.equal(scan.orphan, mode === 'dirsync' ? 1 : ['published', 'lost', 'retry'].includes(mode) ? 2 : 0, mode)
    }
  } finally { await rm(base, { recursive: true, force: true }) }
}
