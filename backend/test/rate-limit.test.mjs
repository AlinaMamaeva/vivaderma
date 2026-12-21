import assert from 'node:assert/strict'
import { randomBytes, createHmac } from 'node:crypto'
import { spawnSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import test from 'node:test'

test('shared admission, trusted proxies, identities, bounded keys, cleanup and failure recovery', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'vd-h5-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const name = 'vd-h5-' + randomBytes(8).toString('hex')
  const password = randomBytes(32).toString('hex')
  const secret = randomBytes(32).toString('hex')
  const origin = 'https://clinic.example.test'
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
    AUTH_JWT_SECRET: secret, RATE_LIMIT_SECRET: secret, CORS_ORIGINS: origin, AUTH_COOKIE_SECURE: 'true',
    ACCOUNT_EMAIL_PROVIDER: 'mock', ACCOUNT_EMAIL_SECRET: randomBytes(32).toString('hex'), ACCOUNT_EMAIL_ORIGIN: origin }
  function docker(...args) {
    const result = spawnSync('docker', args, { env: { ...env, POSTGRES_PASSWORD: password, POSTGRES_DB: 'h5_probe' } })
    assert.equal(result.status, 0, 'Disposable database command failed')
    return result.stdout.toString().trim()
  }
  const container = docker('run', '--pull=never', '-d', '--name', name, '--log-driver', 'none', '--tmpfs',
    '/var/lib/postgresql/data', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17')
  t.after(() => docker('rm', '-f', container))
  for (let i = 0; i < 60; i++) {
    try { docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'); break }
    catch { await wait(500) }
  }
  const host = docker('port', container, '5432/tcp')
  assert.match(host, /^127\.0\.0\.1:\d+$/)
  assert.notEqual(host, '127.0.0.1:5432')
  env.DATABASE_URL = 'postgresql://postgres:' + password + '@' + host + '/h5_probe'
  const migration = spawnSync(resolve('node_modules/.bin/prisma'), ['migrate', 'deploy', '--config', resolve('backend/prisma.config.ts')], { env, cwd })
  assert.equal(migration.status, 0, 'Disposable migration failed')
  const sql = query => docker('exec', container, 'psql', '-XAt', '-U', 'postgres', '-d', 'h5_probe', '-v', 'ON_ERROR_STOP=1', '-c', query)
  assert.equal(sql('select count(*) from _prisma_migrations'), '23')

  const appModule = resolve('backend/dist/app.js')
  const children = []
  t.after(async () => {
    await Promise.all(children.map(child => child.exitCode === null && child.signalCode === null
      ? (async () => { const stopped = once(child, 'exit'); child.kill(); await stopped })() : undefined))
  })
  async function server(trusted = '', module = appModule) {
    const code = `const { app } = await import(${JSON.stringify(module)}); const server = app.listen(0, '127.0.0.1', () => process.send(server.address().port))`
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...env, TRUSTED_PROXY_CIDRS: trusted }, cwd, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    children.push(child)
    const [port] = await Promise.race([once(child, 'message'), once(child, 'exit').then(() => assert.fail('API exited during startup'))])
    return 'http://127.0.0.1:' + port + '/api'
  }
  const [a, b] = await Promise.all([server(), server()])
  const post = (base, path, body, ip) => fetch(base + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...(ip ? { 'X-Forwarded-For': ip } : {}) },
    body: JSON.stringify(body),
  })
  async function results(requests) {
    const responses = await Promise.all(requests)
    for (const response of responses) {
      if (response.status === 429) assert.ok(Number(response.headers.get('retry-after')) > 0)
      await response.arrayBuffer()
    }
    return responses.map(r => r.status)
  }
  function assertBurst(statuses, admitted, allowed = 400) {
    assert.equal(statuses.filter(x => x === allowed).length, admitted)
    assert.equal(statuses.filter(x => x === 429).length, statuses.length - admitted)
  }

  // A direct client cannot reset the same IP bucket with spoofed headers.
  assertBurst(await results(Array.from({ length: 12 }, (_, i) => post(i % 2 ? a : b, '/callbacks', {}, '198.51.100.' + i))), 8)
  assertBurst(await results(Array.from({ length: 8 }, (_, i) => post(i % 2 ? a : b, '/contact', {}, '2001:db8::' + i))), 5)
  assert.equal((await post(b, '/contact', {})).status, 429)

  const [p, q] = await Promise.all([server('127.0.0.1/32'), server('127.0.0.1/32')])
  const proxyIps = ['203.0.113.2', '203.0.113.3']
  for (const ip of proxyIps) assert.ok((await post(p, '/contact', {}, ip)).status === 400)
  assertBurst(await results(Array.from({ length: 7 }, (_, i) =>
    post(i % 2 ? p : q, '/contact', {}, '192.0.2.' + i + ', 2001:db8:1234:1::' + (i + 1)))), 5)
  assertBurst(await results(Array.from({ length: 7 }, (_, i) =>
    post(i % 2 ? p : q, '/contact', {}, i % 2 ? '::ffff:203.0.113.9' : '203.0.113.9'))), 5)

  // Same normalized target, different source networks, same response for unknown accounts.
  const target = 'fictional-' + randomBytes(5).toString('hex') + '@example.test'
  for (let i = 0; i < 8; i++) {
    const r = await post(i % 2 ? p : q, '/auth/security/forgot-password', { email: i % 2 ? target.toUpperCase() : target }, '198.51.100.' + (i+1))
    assert.equal(r.status, 204)
  }
  const denied = await post(q, '/auth/security/forgot-password', { email: target }, '198.51.100.99')
  assert.equal(denied.status, 429)
  assert.equal((await post(q, '/auth/security/forgot-password', { email: 'another@example.test' }, '198.51.100.99')).status, 204)
  // Finish the saturation scenario before testing independently generated accounts.
  // A different address can use the same bounded slot as the exhausted target.
  assert.equal(sql("SELECT count(*) FROM rate_limit_buckets WHERE policy='recoveryAccount' AND next_at>extract(epoch from clock_timestamp())*1000+787500"), '1')
  sql("DELETE FROM rate_limit_buckets WHERE policy='recoveryAccount'")
  let sessionCookie, knownEmail
  for (let i = 0; i < 2; i++) {
    const email = 'patient-' + i + '-' + randomBytes(4).toString('hex') + '@example.test'
    const body = { email, fullName: 'Fictional Patient', password: 'Synthetic-test-password-2026' }
    const requested = await post(p, '/auth/register', { email }, '192.0.2.20')
    assert.equal(requested.status, 202)
    const intake = spawnSync(process.execPath, ['--input-type=module','-e', `const {processAccountIntake}=await import(${JSON.stringify(resolve('backend/dist/services/account-intake.js'))}); await processAccountIntake(); const {prisma}=await import(${JSON.stringify(resolve('backend/dist/config/database.js'))}); await prisma.$disconnect()`], { cwd, env })
    assert.equal(intake.status,0)
    const id = sql("select id from account_actions where kind='REGISTER' and email='"+email+"' and state='PENDING' order by created_at desc limit 1")
    assert.match(id,/^[a-f0-9-]{36}$/)
    const token = createHmac('sha256',Buffer.from(env.ACCOUNT_EMAIL_SECRET,'hex')).update('vivaderma:account-email:register-v1:'+id+':'+email).digest('base64url')
    assert.equal((await post(q,'/auth/register/verify',{token},'192.0.2.20')).status,204)
    const r = await post(p, '/auth/register/complete', {token,fullName:body.fullName,password:body.password}, '192.0.2.20')
    assert.equal(r.status, 201)
    sessionCookie = r.headers.get('set-cookie').split(';')[0]
    knownEmail = email
    assert.equal((await post(q, '/auth/login', { email, password: body.password }, '192.0.2.20')).status, 200)
    assert.equal((await post(q, '/auth/security/forgot-password', { email }, '192.0.2.20')).status, 204)
    if (i === 0) {
      // Model a previously saturated account slot in the disposable DB only.
      const active = "policy='recoveryAccount'"
      assert.equal(sql('SELECT count(*) FROM rate_limit_buckets WHERE '+active), '1')
      const before = sql('SELECT next_at FROM rate_limit_buckets WHERE '+active)
      assert.match(before,/^[0-9]+$/)
      sql('UPDATE rate_limit_buckets SET next_at=(extract(epoch from clock_timestamp())*1000)::bigint+900000 WHERE '+active)
      const busy = await post(p, '/auth/security/forgot-password', {email}, '192.0.2.20')
      assert.equal(busy.status,429)
      assert.equal(busy.headers.get('retry-after'),'113')
      sql('UPDATE rate_limit_buckets SET next_at='+before+' WHERE '+active)
      assert.equal((await post(q, '/auth/security/forgot-password', {email}, '192.0.2.20')).status,204)
    }
  }

  const wrongKnown = await post(p,'/auth/login',{email:knownEmail,password:'Incorrect-fictional-password'},'192.0.2.70')
  assert.equal(wrongKnown.status,401)
  const unknownEmail='unknown-login@example.test'
  for(let i=0;i<12;i++){
    const r=await post(i%2?p:q,'/auth/login',{email:i%2?unknownEmail.toUpperCase():unknownEmail,password:'Incorrect-fictional-password'},'192.0.2.'+(71+i))
    assert.equal(r.status,401)
    assert.equal((await r.json()).error.code,'INVALID_CREDENTIALS')
  }
  assert.equal((await post(q,'/auth/login',{email:unknownEmail,password:'Incorrect-fictional-password'},'192.0.2.90')).status,429)
  assert.equal((await post(q,'/auth/login',{email:knownEmail,password:'Synthetic-test-password-2026'},'192.0.2.90')).status,200)
  assert.equal((await wrongKnown.json()).error.code,'INVALID_CREDENTIALS')

  const token = randomBytes(32).toString('base64url')
  for (let i=0; i<20; i++) assert.equal((await post(i%2?p:q, '/auth/security/reset-password', { token, password: 'Synthetic-reset-password-2026' }, '192.0.2.'+(i+30))).status, 400)
  assert.equal((await post(q, '/auth/security/reset-password', { token, password: 'Synthetic-reset-password-2026' }, '192.0.2.60')).status, 429)

  // Rebase just the direct contact bucket to PostgreSQL's current clock. The
  // earlier credential and reset tests can legitimately refill this bucket.
  const contactSlot = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update('vivaderma-rate-v1\0contact\0v4:127.0.0.1').digest().readUInt16BE()
  const contactBucket = `policy='contact' AND slot=${contactSlot}`
  const contactNext = () => sql(`SELECT next_at FROM rate_limit_buckets WHERE ${contactBucket}`)
  const rebaseContact = offset => sql(`WITH rebased AS (UPDATE rate_limit_buckets SET next_at=(extract(epoch FROM clock_timestamp())*1000)::bigint+${offset} WHERE ${contactBucket} RETURNING next_at) SELECT next_at FROM rebased`)
  // Five admissions per minute: a 12-second interval and 48-second tolerance.
  const before = rebaseContact(60_000)
  assert.match(before, /^\d+$/)
  assert.equal((await post(a, '/contact', {})).status, 429)
  assert.equal(contactNext(), before, 'a denial must not extend the bucket')
  const recovered = rebaseContact(48_000)
  assert.equal((await post(b, '/contact', {})).status, 400)
  assert.equal(BigInt(contactNext()), BigInt(recovered) + 12_000n, 'recovery must consume exactly one admission')
  // Keep the fully exhausted debt relative to the DB clock for the next denial.
  // A host pause must not make an elapsed refill look like an extra admission.
  const exhausted = rebaseContact(60_000)
  assert.equal((await post(a, '/contact', {})).status, 429)
  assert.equal(contactNext(), exhausted)
  sql(`update rate_limit_buckets set next_at=0 where ${contactBucket}`)
  assert.equal((await post(b, '/contact', {})).status, 400)
  const limiterModule = resolve('backend/dist/middleware/rate-limit.js')
  const cleanupCode = `const { cleanupRateLimits, consume, networkIdentity, credentialWork, writingWork } = await import(${JSON.stringify(limiterModule)});
    const assert = (await import('node:assert/strict')).default;
    assert.equal(networkIdentity('::ffff:192.0.2.1'), networkIdentity('192.0.2.1'));
    assert.equal(networkIdentity('2001:db8::1'), networkIdentity('2001:0db8:0:0:0:0:0:ffff'));
    assert.notEqual(networkIdentity('2001:db8::1'), networkIdentity('2001:db8:0:1::1'));
    for (const [wrap, bound] of [[credentialWork,8],[writingWork,4]]) {
      let release;
      const hold = new Promise(resolve => {release=resolve});
      const handler = wrap(async () => {await hold});
      const response = {set() {}};
      const pending=Array.from({length:bound},()=>handler({},response,()=>{}));
      await assert.rejects(handler({},response,()=>{}),e=>e.status===503 && e.code==='WORK_BUSY');
      release(); await Promise.all(pending);
      await handler({},response,()=>{});
    }
    for (let i=0;i<1000;i++) await consume('loginAccount','arbitrary-'+i);
    await cleanupRateLimits();
    const { prisma } = await import(${JSON.stringify(resolve('backend/dist/config/database.js'))});
    await prisma.$disconnect();`
  const housekeeping = spawnSync(process.execPath, ['--input-type=module', '-e', cleanupCode], { cwd, env, timeout: 30_000 })
  assert.equal(housekeeping.status, 0)
  const keys = Number(sql("select count(*) from rate_limit_buckets where policy='loginAccount'"))
  assert.ok(keys > 900 && keys <= 65536)
  assert.equal(sql('select count(*) from rate_limit_buckets where next_at=0'), '0')
  assert.equal(sql("select count(*) from rate_limit_buckets where policy like '%@%' or slot<0 or slot>=65536"), '0')
  const columns = sql("select column_name from information_schema.columns where table_name='rate_limit_buckets' order by 1")
  assert.equal(columns, 'next_at\npolicy\nslot')
  assert.match(sql("select pg_get_constraintdef(oid) from pg_constraint where conrelid='rate_limit_buckets'::regclass and contype='c'"), /65536/)

  // Loss of the limiter never lets expensive requests reach a handler.
  sql('alter table rate_limit_buckets rename to rate_limit_unavailable_test')
  try {
    const unavailable = await post(a, '/callbacks', {})
    assert.equal(unavailable.status, 503)
    assert.equal((await unavailable.json()).error.code, 'RATE_LIMIT_UNAVAILABLE')
    assert.ok(Number(unavailable.headers.get('retry-after')) > 0)
    assert.equal((await fetch(a + '/health')).status, 200)
    assert.equal((await fetch(a + '/auth/logout', {method:'POST',headers:{origin,cookie:sessionCookie}})).status,204)
  } finally {
    sql('alter table rate_limit_unavailable_test rename to rate_limit_buckets')
  }
  assert.equal((await fetch(b + '/auth/me', {headers:{cookie:sessionCookie}})).status,401)
  sql("update rate_limit_buckets set next_at=0 where policy='callback'")
  assert.equal((await post(b, '/callbacks', {})).status, 400)
  docker('pause', container)
  try {
    const dbUnavailable = await fetch(a + '/callbacks', { method:'POST', headers:{origin,'content-type':'application/json'},
      body:'{}', signal:AbortSignal.timeout(12_000) })
    assert.equal(dbUnavailable.status, 503)
    assert.equal((await dbUnavailable.json()).error.code, 'RATE_LIMIT_UNAVAILABLE')
  } finally { docker('unpause', container) }
  await wait(300)
  assert.equal((await post(b, '/callbacks', {})).status, 400)
})
