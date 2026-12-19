import assert from 'node:assert/strict'
import { randomBytes, createHmac } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { Client } from 'pg'
import test from 'node:test'

test('H5 final review: route identity, enumeration, lock isolation, cleanup and cancellation', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'vd-h5-review-'))
  const name = 'vd-h5-review-' + randomBytes(6).toString('hex')
  const password = randomBytes(32).toString('hex')
  const secret = randomBytes(32).toString('hex')
  const origin = 'https://clinic.example.test'
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
    AUTH_JWT_SECRET: secret, RATE_LIMIT_SECRET: secret, ADMIN_MFA_KEY: randomBytes(32).toString('hex'),
    CORS_ORIGINS: origin, AUTH_COOKIE_SECURE: 'true', ACCOUNT_EMAIL_PROVIDER: 'mock',
    ACCOUNT_EMAIL_SECRET: randomBytes(32).toString('hex'), ACCOUNT_EMAIL_ORIGIN: origin }
  let container, db
  const children = []
  const diagnostics = []
  function docker(...args) {
    const result = spawnSync('docker', args, { env: { ...env, POSTGRES_PASSWORD: password, POSTGRES_DB: 'h5_review' } })
    assert.equal(result.status, 0, 'Disposable PostgreSQL command failed')
    return result.stdout.toString().trim()
  }
  function slot(policy, identity) {
    return createHmac('sha256', Buffer.from(secret, 'hex')).update('vivaderma-rate-v1\0'+policy+'\0'+identity).digest().readUInt16BE()
  }
  async function stop(child) {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit')
      child.kill()
      await done
    }
  }
  async function scalar(query, args = []) {
    const { rows } = await db.query(query, args)
    return Object.values(rows[0])[0]
  }
  async function sqlBucket(policy,key) {const r=await db.query('select next_at::text from rate_limit_buckets where policy=$1 and slot=$2',[policy,key]);return r.rows[0]?.next_at}
  const app = resolve('backend/dist/app.js')
  const limiter = resolve('backend/dist/middleware/rate-limit.js')
  const prismaModule = resolve('backend/dist/config/database.js')
  async function server(trust = '', skew = 0) {
    const code = `const original=Date.now; Date.now=()=>original()+${skew}; const {app}=await import(${JSON.stringify(app)}); const s=app.listen(0,'127.0.0.1',()=>process.send(s.address().port))`
    const child = spawn(process.execPath, ['--input-type=module','-e',code],
      { env:{ ...env, TRUSTED_PROXY_CIDRS: trust },cwd,stdio:['ignore','pipe','pipe','ipc'] })
    children.push(child)
    for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>diagnostics.push(chunk.toString()))
    const [port] = await Promise.race([once(child,'message'),once(child,'exit').then(()=>assert.fail('API startup failed'))])
    return { base:'http://127.0.0.1:'+port+'/api', child }
  }
  const request = (s,path,{ method='POST',body={},ip,cookie,requestOrigin=origin,headers={} }={}) =>
    fetch(s.base+path,{method,headers:{origin:requestOrigin,'content-type':'application/json',...(ip?{'X-Forwarded-For':ip}:{}),...(cookie?{cookie}:{}),...headers},
      ...(method==='GET'||method==='HEAD'?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12_000),redirect:'manual'})
  async function status(s,path,options) {const r=await request(s,path,options);await r.arrayBuffer();return r.status}
  const count = (statuses, code) => statuses.filter(x=>x===code).length
  const percentile = (a,p) => +[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.ceil(a.length*p)-1)].toFixed(2)
  const runModule = (code,timeout=30_000) => {
    const r=spawnSync(process.execPath,['--input-type=module','-e',code],{env,cwd,encoding:'utf8',timeout})
    assert.equal(r.status,0,'Isolated probe failed')
    return r.stdout.trim()
  }

  try {
    container=docker('run','--pull=never','-d','--name',name,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17')
    for(let i=0;i<60;i++){try{docker('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres');break}catch{await wait(250)}}
    const host=docker('port',container,'5432/tcp')
    assert.match(host,/^127\.0\.0\.1:\d+$/);assert.notEqual(host,'127.0.0.1:5432')
    env.DATABASE_URL='postgresql://postgres:'+password+'@'+host+'/h5_review'
    assert.equal(spawnSync(resolve('node_modules/.bin/prisma'),['migrate','deploy','--config',resolve('backend/prisma.config.ts')],{env,cwd}).status,0)
    db=new Client({connectionString:env.DATABASE_URL});await db.connect()
    const [a,b,p,q]=await Promise.all([server(),server(),server('127.0.0.1/32,192.0.2.10/32'),server('127.0.0.1/32,192.0.2.10/32')])

    // Routes matched by Express share a single policy even when path case,
    // ending slash, query string or attempted method override changes.
    const aliases=['/callbacks','/CALLBACKS/','/callbacks?variant=1','/Callbacks','/callbacks/?v=2','/callbacks','/CALLBACKS','/callbacks/']
    for(const path of aliases) assert.equal(await status(a,path),400)
    assert.equal(await status(b,'/CALLBACKS/?v=3',{headers:{'X-HTTP-Method-Override':'GET'}}),429)
    for(const candidate of ['/callbacks','/CALLBACKS','/callbacks/']) {
      for(const method of ['GET','HEAD','PUT','DELETE']) assert.equal(await status(a,candidate,{method,headers:{'X-HTTP-Method-Override':'POST'}}),405)
    }
    assert.equal(await status(a,'/%63allbacks'),404)
    const variant=await request(a,'/callbacks',{method:'OPTIONS'})
    assert.ok([200,204].includes(variant.status));await variant.arrayBuffer()

    // Trusted hops are followed right-to-left. Leftmost client-supplied
    // values cannot change identity once an untrusted hop is reached.
    const multi=await Promise.all(Array.from({length:8},(_,i)=>status(i%2?p:q,'/contact',{ip:'203.0.113.'+i+', 198.51.100.8, 192.0.2.10'})))
    assert.equal(count(multi,400),5);assert.equal(count(multi,429),3)
    assert.equal(await status(p,'/contact',{ip:'198.51.100.9, 192.0.2.10'}),400)
    // Case and HEAD fallback use the same catalogue policy.
    assert.equal(await status(a,'/treatments',{method:'GET'}),200)
    await db.query("update rate_limit_buckets set next_at=(extract(epoch from clock_timestamp())*1000)::bigint+59750 where policy='catalog' and slot=$1",[slot('catalog','v4:127.0.0.1')])
    assert.equal(await status(a,'/TREATMENTS/',{method:'HEAD'}),200)
    assert.equal(await status(b,'/treatments?variant=1',{method:'GET'}),429)

    // Untrusted requests must not spend the victim's credential/checkout budget.
    for(const path of ['/auth/security/forgot-password','/auth/security/reset-password','/checkout/review','/checkout/orders']){
      const policy=path.includes('forgot')?'recoveryIp':path.includes('reset')?'securityTokenIp':'checkoutIp'
      const before=await scalar('select count(*)::int from rate_limit_buckets where policy=$1',[policy])
      assert.equal(await status(a,path,{requestOrigin:'https://untrusted.example.test'}),403)
      assert.equal(await scalar('select count(*)::int from rate_limit_buckets where policy=$1',[policy]),before)
    }

    const email='fictional-enumeration@example.test', pass='fictional-review-password'
    const processIntake=()=>runModule(`const {processAccountIntake}=await import(${JSON.stringify(resolve('backend/dist/services/account-intake.js'))});for(let i=0;i<3;i++) await processAccountIntake();const {prisma}=await import(${JSON.stringify(prismaModule)});await prisma.$disconnect()`)
    const requested=await request(p,'/auth/register',{ip:'198.51.100.20',body:{email}})
    assert.equal(requested.status,202)
    const publicBody=await requested.json()
    processIntake()
    const actionId=await scalar("select id from account_actions where kind='REGISTER' and email=$1 and state='PENDING'",[email])
    const token=createHmac('sha256',Buffer.from(env.ACCOUNT_EMAIL_SECRET,'hex')).update('vivaderma:account-email:register-v1:'+actionId+':'+email).digest('base64url')
    assert.equal(await status(p,'/auth/register/verify',{body:{token},ip:'198.51.100.20'}),204)
    const registration=await request(p,'/auth/register/complete',{ip:'198.51.100.20',body:{token,password:pass,fullName:'Fictional Patient'}})
    assert.equal(registration.status,201)
    const sessionCookie=registration.headers.get('set-cookie').split(';')[0]
    const ownId=(await registration.json()).user.id
    const known=[],unknown=[]
    for(let i=0;i<4;i++){
      for(const [target,output] of [[email,known],['fresh-'+i+'@example.test',unknown]]){
        const start=performance.now()
        const r=await request(i%2?p:q,'/auth/register',{ip:'203.0.113.'+(30+i),body:{email:target}})
        assert.equal(r.status,202)
        assert.deepEqual(await r.json(),publicBody)
        assert.equal(r.headers.has('set-cookie'),false)
        output.push(performance.now()-start)
      }
    }
    const limitedKnown=await request(q,'/auth/register',{ip:'203.0.113.50',body:{email:email.toUpperCase()}})
    assert.equal(limitedKnown.status,429);const rateBody=await limitedKnown.json()
    const victim='unregistered-victim@example.test'
    const victimSlot=slot('registrationAccount','email:'+victim)
    const beforeMalformed=await sqlBucket('registrationAccount',victimSlot)
    for(let i=0;i<5;i++)assert.equal(await status(p,'/auth/register',{ip:'203.0.113.'+(60+i),body:{email:victim,password:'x',fullName:'Fictional Review'}}),400)
    assert.equal(await sqlBucket('registrationAccount',victimSlot),beforeMalformed)
    assert.equal(await scalar('select count(*)::int from users where email=$1',[victim]),0)
    assert.equal(await status(q,'/auth/register',{ip:'203.0.113.66',body:{email:victim}}),202)
    assert.equal(await scalar('select count(*)::int from users where email=$1',[victim]),0)
    const unknownBlocked='blocked-nonexistent@example.test'
    await db.query("insert into rate_limit_buckets(policy,slot,next_at) values('registrationAccount',$1,(extract(epoch from clock_timestamp())*1000)::bigint+900000) on conflict(policy,slot) do update set next_at=excluded.next_at",[slot('registrationAccount','email:'+unknownBlocked)])
    const limitedUnknown=await request(q,'/auth/register',{ip:'203.0.113.67',body:{email:unknownBlocked}})
    assert.equal(limitedUnknown.status,429);assert.deepEqual(await limitedUnknown.json(),rateBody)
    assert.equal(await scalar('select count(*)::int from users where email=$1',[unknownBlocked]),0)
    for (const [path,policy,body] of [
        ['/auth/security/forgot-password','recoveryAccount',{email:unknownBlocked,language:'invalid'}],
        ['/contact','intakeAccount',{email:unknownBlocked}],
        ['/auth/login','loginAccount',{email:unknownBlocked,password:''}],
      ]) {
      const key=slot(policy,'email:'+unknownBlocked), prior=await sqlBucket(policy,key)
      assert.equal(await status(p,path,{ip:'203.0.113.68',body}),400)
      assert.equal(await sqlBucket(policy,key),prior)
    }
    t.diagnostic('Registration known vs unused p50 ms (4 each): '+percentile(known,.5)+' / '+percentile(unknown,.5)+'; HTTP 202 / 202, no cookie; both depleted targets 429 with identical error body; malformed requests did not consume target slots')

    const recoveryKnown=[],recoveryUnknown=[]
    for(let i=0;i<8;i++){
      for(const [target,output] of [[email,recoveryKnown],['unknown-recovery@example.test',recoveryUnknown]]){
        const t0=performance.now()
        const r=await request(i%2?p:q,'/auth/security/forgot-password',{ip:'198.51.100.'+(40+i),body:{email:target.toUpperCase()}})
        assert.equal(r.status,204);assert.equal(await r.text(),'')
        output.push(performance.now()-t0)
      }
    }
    const recoveryErrors=[]
    for(const target of [email,'unknown-recovery@example.test']){
      const r=await request(q,'/auth/security/forgot-password',{ip:'198.51.100.70',body:{email:target}})
      assert.equal(r.status,429);recoveryErrors.push(await r.json())
    }
    assert.deepEqual(...recoveryErrors)
    processIntake()
    assert.equal(await scalar("select count(*)::int from account_actions where user_id=$1 and kind='RESET'",[ownId]),1)
    assert.equal(await scalar("select count(*)::int from account_actions where email='unknown-recovery@example.test'"),0)
    const verificationHeaders={cookie:sessionCookie,'X-Private-Identity':ownId}
    const badToken=randomBytes(32).toString('base64url')
    assert.equal(await status(a,'/auth/security/verify-email',{headers:verificationHeaders,body:{token:badToken}}),400)
    assert.equal(await status(a,'/auth/security/resend-verification',{headers:verificationHeaders,body:{}}),204)
    assert.equal(await status(a,'/auth/security/resend-verification',{body:{email}}),401)
    t.diagnostic('Recovery known vs unknown p50/p95 ms (8 each): '+percentile(recoveryKnown,.5)+'/'+percentile(recoveryKnown,.95)+' vs '+percentile(recoveryUnknown,.5)+'/'+percentile(recoveryUnknown,.95)+'; all 204, then identical 429; one known mock reset action')

    // Actor limit must run before H3 staff audit writes. Seed a fictional
    // enrolled staff session using the same signing/encryption implementation.
    const staff=JSON.parse(runModule(`const { prisma }=await import(${JSON.stringify(prismaModule)});const { hashPassword,signSession }=await import(${JSON.stringify(resolve('backend/dist/services/auth.js'))});const { seal }=await import(${JSON.stringify(resolve('backend/dist/services/staff-crypto.js'))});const u=await prisma.user.create({data:{email:'fictional-staff@example.test',fullName:'Synthetic Staff',passwordHash:await hashPassword('fictional-review-password'),role:'ADMIN'}});await prisma.staffAccess.create({data:{userId:u.id,role:'OWNER',secret:seal(u.id,'JBSWY3DPEHPK3PXP')}});const session=await prisma.authSession.create({data:{userId:u.id,staffVersion:0,mfaAt:new Date(),activityAt:new Date(),expiresAt:new Date(Date.now()+3600000)}});console.log(JSON.stringify({id:u.id,sessionId:session.id,cookie:'__Host-vivaderma-session='+await signSession(u.id,session.id,Math.floor(Date.now()/1000)+3600,true)}));await prisma.$disconnect()`))
    await db.query("insert into rate_limit_buckets(policy,slot,next_at) values('actorRead',$1,(extract(epoch from clock_timestamp())*1000)::bigint+60000) on conflict(policy,slot) do update set next_at=excluded.next_at",[slot('actorRead','user:'+staff.id)])
    const auditBefore=await scalar('select count(*)::int from "AccessEvent" where actor=$1',[staff.id])
    assert.equal(await status(a,'/admin/dashboard',{method:'GET',cookie:staff.cookie}),429)
    assert.equal(await scalar('select count(*)::int from "AccessEvent" where actor=$1',[staff.id]),auditBefore)
    await db.query("update auth_sessions set \"activityAt\"=now()-interval '16 minutes' where id=$1",[staff.sessionId])
    assert.equal(await status(b,'/auth/me',{method:'GET',cookie:staff.cookie}),401)

    const secondLogin=await request(q,'/auth/login',{ip:'198.51.100.80',body:{email,password:pass}})
    assert.equal(secondLogin.status,200)
    const secondCookie=secondLogin.headers.get('set-cookie').split(';')[0]
    await secondLogin.arrayBuffer()

    // Lock contention must stay in the independent four-connection limiter
    // pool. Keep the lock held throughout attack and privacy operation.
    const saved=await scalar("select next_at::text from rate_limit_buckets where policy='callback' and slot=$1",[slot('callback','v4:127.0.0.1')])
    await db.query('BEGIN')
    try {
      await db.query('LOCK TABLE rate_limit_buckets IN ACCESS EXCLUSIVE MODE')
      const flood=Array.from({length:32},()=>status(a,'/callbacks'))
      await wait(130)
      const waiting=await scalar("select count(*)::int from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%INSERT INTO rate_limit_buckets%'")
      assert.ok(waiting>0&&waiting<=4)
      const started=performance.now()
      assert.equal(await status(a,'/auth/logout',{cookie:sessionCookie}),204)
      const logoutMs=performance.now()-started
      assert.ok(logoutMs<2000)
      const revokeStarted=performance.now()
      assert.equal(await status(a,'/auth/security/sessions',{method:'DELETE',cookie:secondCookie,headers:{'X-Private-Identity':ownId}}),204)
      const revokeMs=performance.now()-revokeStarted
      assert.ok(revokeMs<2000)
      const failures=await Promise.all(flood)
      assert.equal(count(failures,503),32)
      assert.equal(await scalar("select count(*)::int from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and application_name='vivaderma-rate-limiter'"),0)
      t.diagnostic('Limiter lock waiters '+waiting+'; authenticated logout '+Math.round(logoutMs)+' ms; explicit session revocation '+Math.round(revokeMs)+' ms; all 32 blocked admissions returned 503')
    }finally{await db.query('ROLLBACK')}
    assert.equal(await scalar("select next_at::text from rate_limit_buckets where policy='callback' and slot=$1",[slot('callback','v4:127.0.0.1')]),saved)
    assert.equal(await status(b,'/auth/me',{method:'GET',cookie:sessionCookie}),401)
    assert.equal(await status(b,'/auth/me',{method:'GET',cookie:secondCookie}),401)

    // Failure after a row would be updated rolls back the limiter statement.
    await db.query("update rate_limit_buckets set next_at=0 where policy='callback'")
    await db.query("create function h5_fixture_fail() returns trigger language plpgsql as $$begin raise exception 'fixture only'; end$$")
    await db.query("create trigger h5_fixture_fail before update on rate_limit_buckets for each row execute function h5_fixture_fail()")
    try {assert.equal(await status(a,'/callbacks'),503)}
    finally {await db.query('drop trigger h5_fixture_fail on rate_limit_buckets');await db.query('drop function h5_fixture_fail()')}
    assert.equal(await scalar("select next_at::text from rate_limit_buckets where policy='callback' and slot=$1",[slot('callback','v4:127.0.0.1')]),'0')

    // Concurrent cleanup and refill across a deliberately skewed pair of
    // API processes. Database timestamps, never their JavaScript clocks.
    const [fast,slow]=await Promise.all([server('',3600000),server('',-3600000)])
    const cleanupCode=`const {cleanupRateLimits,closeRateLimits}=await import(${JSON.stringify(limiter)});await cleanupRateLimits();await closeRateLimits()`
    await db.query("update rate_limit_buckets set next_at=0 where policy='callback'")
    const cleanup=spawn(process.execPath,['--input-type=module','-e',cleanupCode],{env,cwd,stdio:'ignore'})
    const cleaned=once(cleanup,'exit')
    const runs=await Promise.all(Array.from({length:12},(_,i)=>status(i%2?fast:slow,'/callbacks')))
    assert.equal((await cleaned)[0],0)
    assert.equal(count(runs,400),8);assert.equal(count(runs,429),4)
    const future=await scalar("select (next_at-(extract(epoch from clock_timestamp())*1000)::bigint)::int from rate_limit_buckets where policy='callback' and slot=$1",[slot('callback','v4:127.0.0.1')])
    assert.ok(future>40000&&future<=60000)

    // Bound an entirely populated policy, exercise many arbitrary inputs
    // through the real admission API, then expire and clean in batches.
    await db.query("insert into rate_limit_buckets(policy,slot,next_at) select 'loginAccount',i,0 from generate_series(0,65535) i on conflict (policy,slot) do nothing")
    const arbitraryCode=`const {consume,closeRateLimits}=await import(${JSON.stringify(limiter)});for(let i=0;i<2000;i+=4)await Promise.all(Array.from({length:4},(_,j)=>consume('loginAccount','synthetic-cardinality-'+(i+j))));await closeRateLimits()`
    runModule(arbitraryCode)
    assert.equal(await scalar("select count(*)::int from rate_limit_buckets where policy='loginAccount'"),65536)
    const filledBytes=await scalar("select pg_total_relation_size('rate_limit_buckets')::int")
    await db.query("update rate_limit_buckets set next_at=0 where policy='loginAccount'")
    // Explicitly lock one expired row so cleanup must skip it.
    const lockClient=new Client({connectionString:env.DATABASE_URL});await lockClient.connect()
    try{
      await lockClient.query('BEGIN')
      await lockClient.query("select slot from rate_limit_buckets where policy='loginAccount' and slot=0 for update")
      runModule(cleanupCode)
      assert.equal(await scalar("select count(*)::int from rate_limit_buckets where policy='loginAccount' and slot=0"),1)
      const remaining=await scalar("select count(*)::int from rate_limit_buckets where policy='loginAccount'")
      assert.ok(remaining>=64536&&remaining<65536)
      await lockClient.query('ROLLBACK')
    }finally{await lockClient.end()}
    const drainCode=`const {cleanupRateLimits,closeRateLimits}=await import(${JSON.stringify(limiter)});for(let i=0;i<70;i++)await cleanupRateLimits();await closeRateLimits()`
    runModule(drainCode)
    assert.equal(await scalar("select count(*)::int from rate_limit_buckets where policy='loginAccount'"),0)
    const cleanedBytes=await scalar("select pg_total_relation_size('rate_limit_buckets')::int")
    t.diagnostic('High cardinality: 65,536 slots plus 2,000 real admissions remained capped; 0 expired login rows after cleanup; relation bytes '+filledBytes+' before and '+cleanedBytes+' after (physical vacuum is separate)')
    assert.equal(await scalar("select count(*)::int from rate_limit_buckets where policy='callback' and slot=$1",[slot('callback','v4:127.0.0.1')]),1)

    // Actual sockets and process termination exercise the local work gate.
    const workCode=`const {credentialWork}=await import(${JSON.stringify(limiter)});const {createServer}=await import('node:http');let holds=[];const handler=credentialWork(async(req,res)=>{process.send('entered');await new Promise(r=>holds.push(r));if(!res.destroyed)res.end('done')});const server=createServer((req,res)=>{res.set=(key,value)=>res.setHeader(key,value);handler(req,res,()=>{}).catch(error=>{res.statusCode=error.status??500;res.end()})});process.on('message',()=>{const a=holds;holds=[];a.forEach(r=>r())});server.listen(0,'127.0.0.1',()=>process.send(server.address().port))`
    async function workServer(){
      const child=spawn(process.execPath,['--input-type=module','-e',workCode],{env,cwd,stdio:['ignore','ignore','ignore','ipc']});children.push(child)
      const [port]=await once(child,'message');return {child,url:'http://127.0.0.1:'+port}
    }
    const work=await workServer()
    let entered=0
    work.child.on('message',msg=>{if(msg==='entered')entered++})
    const abort=new AbortController()
    const held=Array.from({length:8},(_,i)=>fetch(work.url,{signal:i===0?abort.signal:AbortSignal.timeout(10000)}).then(r=>r.status,()=>0))
    for(let i=0;i<100&&entered<8;i++)await wait(20)
    assert.equal(entered,8);abort.abort()
    assert.equal((await fetch(work.url)).status,503)
    work.child.send('release');assert.equal(count(await Promise.all(held),200),7)
    const next=fetch(work.url).then(r=>r.status,()=>0)
    for(let i=0;i<100&&entered<9;i++)await wait(20)
    assert.equal(entered,9)
    // Kill while work remains active; local admission is recreated on restart.
    await stop(work.child);assert.equal(await next,0)
    const replacement=await workServer()
    const admitted=once(replacement.child,'message')
    const result=fetch(replacement.url)
    assert.equal((await admitted)[0],'entered');replacement.child.send('release')
    assert.equal((await result).status,200)
    t.diagnostic('Cancellation retained active slot until handler settled; new process admitted after interrupted instance terminated')
    const log=diagnostics.join('')
    assert.match(log,/RATE_LIMIT/)
    for(const canary of [email,pass,secret,password,env.DATABASE_URL,sessionCookie.split('=')[1],badToken,'198.51.100.8','203.0.113.50'])assert.ok(!log.includes(canary),'Sensitive fixture leaked to diagnostic output')
    assert.equal(await scalar("select count(*)::int from rate_limit_buckets where policy like '%@%' or slot<0 or slot>=65536"),0)
    t.diagnostic('Rate-limit error logs contain fixed labels; raw synthetic identifiers, addresses, tokens and secrets absent')
  } finally {
    await Promise.all(children.map(stop))
    if(db)await db.end().catch(()=>{})
    if(container)docker('rm','-f',container)
    await rm(cwd,{recursive:true,force:true})
  }
})
