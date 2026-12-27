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

test('Independent cluster transfer and restored OWNER access', async t => {
  assert.equal(process.env.NODE_ENV, undefined)
  assert.equal(process.env.DATABASE_URL, undefined)
  assert.equal((await import('node:fs')).existsSync('backend/.env'), false)
  const cwd = mkdtempSync(join(tmpdir(), 'vd-staff-'))
  const cleanup = [() => rmSync(cwd, { recursive: true, force: true })]
  t.after(async () => {
    const errors = []
    for (const stop of cleanup.reverse()) {
      try { await stop() } catch { errors.push('cleanup failed') }
    }
    assert.equal(errors.length, 0)
  })
  const name = 'vd-r2-probe-' + hex(8)
  const password = hex(24)
  const dockerHome = process.env.HOME
  function docker(...args) {
    const result = spawnSync('docker', args, { encoding: 'utf8', env: {
      HOME: dockerHome, PATH: process.env.PATH, POSTGRES_PASSWORD: password, POSTGRES_DB: 'h3_probe',
    } })
    assert.equal(result.status, 0, 'Docker ' + args[0] + ' failed')
    return result.stdout.trim()
  }
  docker('run', "--pull=never", '-d', '--name', name, '--log-driver', 'none', '--tmpfs', '/var/lib/postgresql/data',
    '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', 'postgres:17.12')
  cleanup.push(() => docker('rm', '-f', name))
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
    {cwd,env,stdio:"pipe"})
  assert.equal(migration.status,0)
  const restricted = hex(24)
  const {Client} = await import('pg')
  const owner = new Client({connectionString:env.DATABASE_URL})
  await owner.connect()
  try {
    const grants=cred=>`CREATE ROLE portal_runtime LOGIN PASSWORD '${cred}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT SELECT, UPDATE(password_hash,session_version,updated_at) ON users TO portal_runtime;
      GRANT SELECT, UPDATE("lastStep",recovery,secret,"grantHash","grantUntil","pendingSecret","challengeHash","challengeUntil","challengeVersion",failures,"lockedUntil") ON "StaffAccess" TO portal_runtime;
      GRANT SELECT,INSERT,UPDATE,DELETE ON auth_sessions,rate_limit_buckets TO portal_runtime;
      GRANT SELECT,INSERT ON "AccessEvent" TO portal_runtime;
      GRANT SELECT,UPDATE(state) ON account_actions TO portal_runtime;`
    await owner.query(grants(restricted))
    const {randomUUID}=await import('node:crypto')
    const bcrypt = await import('bcryptjs')
    const hash=await bcrypt.hash(env.H3_MARKER,10)
    const id=randomUUID()
    const email=hex(8)+'@example.test'
    const patient='other-'+email
    await owner.query("INSERT INTO users(id,full_name,email,password_hash,role,updated_at) VALUES ($1,'Example',$2,$3,'ADMIN',now()),($4,'Example',$5,$3,'PATIENT',now())",[id,email,hash,randomUUID(),patient])
    const operator=spawnSync(process.execPath,['--input-type=module','-e',`
      const {grantEnrollment}=await import('${new URL('../dist/services/staff.js',import.meta.url)}')
      const {prisma}=await import('${new URL('../dist/config/database.js',import.meta.url)}')
      const {writeSync}=await import('node:fs')
      writeSync(3,await grantEnrollment(process.env.TEST_ID))
      await prisma.$disconnect()`],{cwd,env:{...env,TEST_ID:id},stdio:['ignore','ignore','ignore','pipe']})
    assert.equal(operator.status,0)
    Object.assign(process.env,env,{STAFF_PORTAL_ONLY:'true',PRIVATE_PHOTO_WRITES:'paused',RATE_LIMIT_SECRET:hex(32),
      DATABASE_URL:'postgresql://portal_runtime:'+restricted+'@'+address+'/h3_probe'})
    assert.equal(process.env.NODE_ENV,"test")
    const {app}=await import('../dist/app.js')
    const {prisma}=await import('../dist/config/database.js')
    const {closeRateLimits}=await import('../dist/middleware/rate-limit.js')
    const server=app.listen(0,'127.0.0.1')
    await new Promise(resolve=>server.once('listening',resolve))
    cleanup.push(async()=>{server.close(); await prisma.$disconnect();await closeRateLimits()})
    const call=(path,body,cookie='',origin=env.CORS_ORIGINS)=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:body?'POST':'GET',headers:{origin,cookie,'X-Private-Identity':id,'content-type':'application/json'},body:body&&JSON.stringify(body)})
    const {checkStaffSurface}=await import('../../deploy/staff-acceptance.mjs')
    await checkStaffSurface('http://127.0.0.1:'+server.address().port)
    const loginPage=await fetch('http://127.0.0.1:'+server.address().port+'/login')
    assert.equal(loginPage.status,200)
    assert.ok(loginPage.headers.get('content-security-policy').includes("frame-ancestors 'none'"))
    assert.ok((await loginPage.text()).includes('/assets/'))
    const password=env.H3_MARKER
    assert.equal((await call('ready')).status,200)
    const bad=await call('auth/login',{email,password},'','https://outside.example.test')
    assert.equal(bad.status,403)
    assert.equal(bad.headers.has('access-control-allow-origin'),false)
    assert.equal((await call('auth/login',{email:patient,password})).status,401)
    const start=await call('auth/login',{email,password,enrollment:operator.output[3].toString()})
    assert.equal(start.status,202)
    const challenge=start.headers.get('set-cookie').split(';')[0]
    assert.equal((await call('auth/me',null,challenge)).status,401)
    const {TOTP}=await import('otpauth')
    const {manual}=await start.json()
    const verified=await call('auth/staff/verify',{code:new TOTP({secret:manual}).generate()},challenge)
    assert.equal(verified.status,200)
    const result=await verified.json()
    assert.equal(result.user.staffRole,'OWNER')
    assert.equal(result.recoveryCodes.length,8)
    const session=verified.headers.getSetCookie()[0]
    assert.ok(['HttpOnly','Secure','SameSite=Lax','Path=/','__Host-'].every(x=>session.includes(x)))
    const cookie=session.split(';')[0]
    for(const path of ['auth/me','auth/security/settings'])assert.equal((await call(path,null,cookie)).status,200)
    for(const path of ['admin/patients','admin/dashboard','account','shop','orders'])assert.equal((await call(path,null,cookie)).status,404)
    for(const path of ['auth/register','auth/security/forgot-password','auth/staff/manage/'+id,'appointments','checkout','account/photos','stripe','callbacks'])assert.equal((await call(path,{},cookie)).status,404)
    await assert.rejects(prisma.$queryRawUnsafe('SELECT 1 FROM patient_photos LIMIT 0'))
    await assert.rejects(prisma.$executeRawUnsafe('DELETE FROM "AccessEvent" WHERE false'))
    const stored=(await owner.query('SELECT secret,recovery FROM "StaffAccess"')).rows[0]
    assert.ok(stored.secret && !stored.secret.includes(manual) && !stored.recovery.includes(result.recoveryCodes[0]))
    await assert.rejects(prisma.$executeRawUnsafe('UPDATE "StaffAccess" SET role=role WHERE false'))
    await assert.rejects(prisma.$executeRawUnsafe('UPDATE users SET role=role WHERE false'))
    const sql=(await import('node:fs')).readFileSync(join(root,'deploy/staff-audit.sql'),'utf8')
    const [controls]=await prisma.$queryRawUnsafe(sql)
    // The disposable loopback fixture has plaintext DB transport and one negative patient fixture.
    assert.deepEqual(controls,{tls:false,limited:true,no_memberships:true,no_ddl:true,no_other_table_access:true,no_role_management:true,append_audit:true,session_controls:true,valid_account_roles:true})
    const dest='vd-r2-target-'+hex(8)
    const admin=hex(24),runtime=hex(24)
    const env2={HOME:dockerHome,PATH:process.env.PATH,POSTGRES_PASSWORD:admin,POSTGRES_DB:'restore_probe'}
    const launchTarget=spawnSync('docker',['run','--pull=never','-d','--name',dest,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17.12'],{env:env2})
    assert.equal(launchTarget.status,0)
    cleanup.push(()=>docker('rm','-f',dest))
    for(let i=0;i<60;i++){
      try{docker('exec',dest,'pg_isready','-h','127.0.0.1','-U','postgres','-d','restore_probe');break}
      catch{if(i===59)assert.fail('target startup');await wait(500)}
    }
    const addr=docker('port',dest,'5432/tcp')
    assert.ok(/^127[.]0[.]0[.]1:[0-9]+$/.test(addr)&&addr!==address&&addr!=='127.0.0.1:5432')
    const targetURL='postgresql://portal_runtime:'+runtime+'@'+addr+'/restore_probe'
    const started=Date.now()
    const {createHash,createCipheriv,createDecipheriv}=await import('node:crypto')
    const digest=buf=>createHash('sha256').update(buf).digest('hex')
    const dump=spawnSync('docker',['exec',name,'pg_dump','-U','postgres','-Fc','--no-owner','--no-acl','h3_probe'],{env:env2,maxBuffer:16000000})
    assert.equal(dump.status,0)
    const fingerprint=digest(dump.stdout)
    const keyBytes=randomBytes(32),iv=randomBytes(12)
    const enc=createCipheriv('aes-256-gcm',keyBytes,iv)
    const archive=Buffer.concat([enc.update(dump.stdout),enc.final()])
    const tag=enc.getAuthTag()
    dump.stdout.fill(0)
    function decrypt(k){
      const dec=createDecipheriv('aes-256-gcm',k,iv)
      dec.setAuthTag(tag)
      return Buffer.concat([dec.update(archive),dec.final()])
    }
    assert.throws(()=>decrypt(randomBytes(32)))
    const input=decrypt(keyBytes)
    assert.ok(digest(input)===fingerprint)
    const load=spawnSync('docker',['exec','-i',dest,'pg_restore','--single-transaction','--no-owner','--no-acl','-U','postgres','-d','restore_probe'],{input,env:env2})
    input.fill(0);keyBytes.fill(0)
    assert.equal(load.status,0)
    const restored=new Client({connectionString:'postgresql://postgres:'+admin+'@'+addr+'/restore_probe'})
    await restored.connect()
    try {
      await restored.query(grants(runtime))
      const role=new Client({connectionString:targetURL})
      await role.connect()
      try {
        assert.deepEqual((await role.query(sql)).rows[0],controls)
        await assert.rejects(role.query('SELECT 1 FROM patient_photos LIMIT 0'),e=>e.code==='42501')
      }finally{await role.end()}
      const inventory=async c=>(await c.query("select tablename from pg_tables where schemaname='public' order by tablename")).rows.map(r=>r.tablename)
      const tables=await inventory(owner)
      assert.deepEqual(await inventory(restored),tables)
      for(const t of tables){
        assert.ok(/^[a-zA-Z0-9_]+$/.test(t))
        const signature=async c=>digest(JSON.stringify((await c.query('SELECT to_jsonb(x)::text rowdata FROM public."'+t+'" x ORDER BY 1')).rows))
        assert.ok(await signature(owner)===await signature(restored),'table contents differ')
      }
      const {readFileSync}=await import('node:fs')
      const records=(await restored.query('select migration_name,checksum from _prisma_migrations')).rows
      assert.equal(records.length,24)
      for(const row of records)assert.ok(digest(readFileSync(join(root,'backend/prisma/migrations',row.migration_name,'migration.sql')))===row.checksum)
      console.log('Matched tables',tables.length,'and migrations',records.length)
      const check=async sql=>(await restored.query(sql)).rows[0].n
      assert.equal(await check('select count(*)::int n from auth_sessions'),1)
      assert.equal(await check('select cardinality(recovery) n from "StaffAccess"'),8)
      assert.equal(await check('select count(*)::int n from _prisma_migrations where finished_at is not null'),24)
      const {openFactor}=await import('../dist/services/staff-crypto.js')
      const ciphertext=(await restored.query('select secret from "StaffAccess"')).rows[0].secret
      assert.ok(openFactor(id,ciphertext)===manual)
      const key=process.env.ADMIN_MFA_KEY
      process.env.ADMIN_MFA_KEY=hex(32)
      assert.throws(()=>openFactor(id,ciphertext))
      process.env.ADMIN_MFA_KEY=key
      await restored.query(`BEGIN;
        DELETE FROM auth_sessions;
        UPDATE users SET session_version=session_version+1 WHERE role='ADMIN';
        UPDATE "StaffAccess" SET recovery='{}',"challengeHash"=null,"challengeUntil"=null,"challengeVersion"=null,
          "grantHash"=null,"grantUntil"=null,"pendingSecret"=null;
        COMMIT`)
      assert.equal(await check('select count(*)::int n from auth_sessions'),0)
      assert.equal(await check('select cardinality(recovery) n from "StaffAccess"'),0)
      console.log('Synthetic dump/restore and fencing ms',Date.now()-started)
    } finally {await restored.end()}
    const script=`
      import assert from 'node:assert/strict'
      import {readFileSync} from 'node:fs'
      import {TOTP} from 'otpauth'
      const {manual,password,email,cookie,old}=JSON.parse(readFileSync(0,'utf8'))
      const {app}=await import('${new URL('../dist/app.js',import.meta.url)}')
      const {prisma}=await import('${new URL('../dist/config/database.js',import.meta.url)}')
      const {closeRateLimits}=await import('${new URL('../dist/middleware/rate-limit.js',import.meta.url)}')
      const srv=app.listen(0,'127.0.0.1')
      await new Promise(r=>srv.once('listening',r))
      const call=(path,body,cookie='')=>fetch('http://127.0.0.1:'+srv.address().port+'/api/auth/'+path,{
        method:body?'POST':'GET',headers:{origin:process.env.CORS_ORIGINS,'content-type':'application/json',cookie},body:body&&JSON.stringify(body)})
      const login=async()=>{const r=await call('login',{email,password});assert.equal(r.status,202);return r.headers.get('set-cookie').split(';')[0]}
      try {
        assert.equal((await call('me',null,cookie)).status,401)
        assert.equal((await call('staff/verify',{code:old},await login())).status,403)
        const now=Date.now
        let tick=now()+60000
        Date.now=()=>tick
        const otp=new TOTP({secret:manual})
        const r=await call('staff/verify',{code:otp.generate({timestamp:tick})},await login())
        assert.equal(r.status,200)
        const fresh=r.headers.getSetCookie()[0].split(';')[0]
        assert.equal((await call('me',null,fresh)).status,200)
        tick+=30000
        assert.equal((await call('staff/step',{scope:'codes',code:otp.generate({timestamp:tick})},fresh)).status,204)
        const replace=await call('staff/codes',{},fresh)
        assert.equal(replace.status,200)
        const list=(await replace.json()).recoveryCodes
        assert.ok(list.length===8 && !list.includes(old))
        assert.equal((await call('staff/verify',{code:list[0]},await login())).status,200)
        assert.equal((await call('me',null,fresh)).status,401)
        assert.equal((await call('staff/verify',{code:list[0]},await login())).status,403)
      } finally {srv.close();await prisma.$disconnect();await closeRateLimits()}`
    const child=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:root,encoding:'utf8',timeout:25000,
      env:{...process.env,DATABASE_URL:targetURL},
      input:JSON.stringify({manual,password,email,cookie,old:result.recoveryCodes[0]})})
    if(child.status!==0)console.log('Failed at',child.stderr.match(/eval[^ ]*:[0-9]+:[0-9]+/g)?.slice(0,1),child.stderr.match(/\d{3} !== \d{3}/)?.[0])
    assert.equal(child.status,0)
    assert.equal((await call('auth/logout' ,{},cookie)).status,204)
    assert.equal((await call('auth/me',null,cookie)).status,401)
  } finally {await owner.end()}
})
