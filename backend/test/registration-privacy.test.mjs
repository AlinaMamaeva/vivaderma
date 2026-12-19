import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, createHmac, createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { Client } from 'pg'

test('email-first signup and asynchronous recovery: privacy, ownership, replay, abuse and queue bounds', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'vd-h5-register-'))
  const name = 'vd-h5-register-' + randomBytes(6).toString('hex')
  const dbPassword = randomBytes(32).toString('hex')
  const emailSecret = randomBytes(32).toString('hex')
  const origin = 'https://clinic.example.test'
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV:'test', CORS_ORIGINS:origin,
    AUTH_JWT_SECRET:randomBytes(32).toString('hex'), RATE_LIMIT_SECRET:randomBytes(32).toString('hex'),
    ADMIN_MFA_KEY:randomBytes(32).toString('hex'), AUTH_COOKIE_SECURE:'true', ACCOUNT_EMAIL_PROVIDER:'mock',
    ACCOUNT_EMAIL_ORIGIN:origin, ACCOUNT_EMAIL_SECRET:emailSecret, ACCOUNT_EMAIL_APPROVED:'false' }
  const appPath=resolve('backend/dist/app.js'), prismaPath=resolve('backend/dist/config/database.js')
  const intakePath=resolve('backend/dist/services/account-intake.js'), mailPath=resolve('backend/dist/services/account-email.js')
  const children=[], logs=[]
  let container,db
  const pass='Fictional-review-password-2026'
  function docker(...args){const r=spawnSync('docker',args,{env:{...env,POSTGRES_PASSWORD:dbPassword,POSTGRES_DB:'signup_probe'}});assert.equal(r.status,0,'Disposable database command failed');return r.stdout.toString().trim()}
  const scalar=async(q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0]
  async function server(extra={}){
    const code=`const {app}=await import(${JSON.stringify(appPath)});const s=app.listen(0,'127.0.0.1',()=>process.send(s.address().port))`
    const child=spawn(process.execPath,['--input-type=module','-e',code],{env:{...env,TRUSTED_PROXY_CIDRS:'127.0.0.1/32',...extra},cwd,stdio:['ignore','pipe','pipe','ipc']})
    children.push(child)
    for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>logs.push(chunk.toString()))
    const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>assert.fail('API exited during startup'))])
    return 'http://127.0.0.1:'+port+'/api'
  }
  const request=(s,path,body,ip='192.0.2.1',extra={})=>fetch(s+path,{method:'POST',headers:{origin,'content-type':'application/json','X-Forwarded-For':ip,...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(10000),redirect:'manual'})
  async function status(s,path,body,ip,headers){const r=await request(s,path,body,ip,headers);await r.arrayBuffer();return r.status}
  function run(code){
    const r=spawnSync(process.execPath,['--input-type=module','-e',code],{env,cwd,encoding:'utf8',timeout:45000})
    assert.equal(r.status,0,'Isolated email worker probe failed')
    return r.stdout.trim()
  }
  function intake(rounds=12){run(`const {processAccountIntake}=await import(${JSON.stringify(intakePath)});for(let i=0;i<${rounds};i++)await processAccountIntake();const {prisma}=await import(${JSON.stringify(prismaPath)});await prisma.$disconnect()`)}
  const tokenFor=action=>createHmac('sha256',Buffer.from(emailSecret,'hex')).update('vivaderma:account-email:'+(action.kind==='REGISTER'?'register-v1:'+action.id+':'+action.email:action.kind+':'+action.id)).digest('base64url')
  const action=async(kind,email)=>(await db.query("select id,kind,email,digest,state,expires_at from account_actions where kind=$1::\"AccountActionKind\" and email=$2 order by created_at desc limit 1",[kind,email])).rows[0]
  const emailKey=email=>createHmac('sha256',Buffer.from(emailSecret,'hex')).update('vivaderma:email-intake:v1:'+email).digest()
  const rateSlot=(kind,identity)=>createHmac('sha256',Buffer.from(env.RATE_LIMIT_SECRET,'hex')).update('vivaderma-rate-v1\0'+kind+'\0'+identity).digest().readUInt16BE()
  function responseSignature(r,body){return {status:r.status,body,cache:r.headers.get('cache-control'),type:r.headers.get('content-type'),length:r.headers.get('content-length'),cookie:r.headers.get('set-cookie'),location:r.headers.get('location'),retry:r.headers.get('retry-after')}}
  const perc=(xs,p)=>+[...xs].sort((a,b)=>a-b)[Math.min(xs.length-1,Math.ceil(xs.length*p)-1)].toFixed(2)
  const timing=xs=>({p50:perc(xs,.5),p95:perc(xs,.95),p99:perc(xs,.99),samples:xs.length})
  try{
    container=docker('run','--pull=never','-d','--name',name,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17')
    for(let i=0;i<60;i++){try{docker('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres');break}catch{await wait(250)}}
    const host=docker('port',container,'5432/tcp');assert.match(host,/^127\.0\.0\.1:\d+$/);assert.notEqual(host,'127.0.0.1:5432')
    env.DATABASE_URL='postgresql://postgres:'+dbPassword+'@'+host+'/signup_probe'
    assert.equal(spawnSync(resolve('node_modules/.bin/prisma'),['migrate','deploy','--config',resolve('backend/prisma.config.ts')],{env,cwd}).status,0)
    db=new Client({connectionString:env.DATABASE_URL});await db.connect()
    assert.equal(await scalar('select count(*)::int from _prisma_migrations'),23)
    const [a,b]=await Promise.all([server(),server()])
    const email='fictional-owner@example.test'
    // Historical clinic association is deliberately unrelated to signup.
    const hist=await scalar("insert into patient_profiles(id,full_name,email,updated_at) values(gen_random_uuid(),'Historical Fictional Patient',$1,now()) returning id",[email])
    await db.query("insert into treatments(id,name,duration,is_active) values('signup-fixture','Fictional Treatment',30,true)")
    const appt=await scalar("insert into appointments(id,patient_profile_id,treatment_id,treatment_name,treatment_duration,appointment_date,starts_at,ends_at,client_name,email,phone,status) values(gen_random_uuid(),$1,'signup-fixture','Fictional Treatment',30,'2026-01-01','2026-01-01T12:00Z','2026-01-01T12:30Z','Historical Fictional Patient',$2,'2125550101','CANCELLED') returning id",[hist,email])
    const queued=await Promise.all(Array.from({length:3},(_,i)=>request(i%2?a:b,'/auth/register',{email:i%2?email.toUpperCase():email},'192.0.2.'+(10+i))))
    assert.ok(queued.some(r=>r.status===202))
    for(const r of queued){assert.ok([202,503].includes(r.status));assert.equal(r.headers.has('set-cookie'),false);await r.arrayBuffer()}
    assert.equal(await scalar('select count(*)::int from users where email=$1',[email]),0)
    assert.equal(await scalar("select count(*)::int from account_email_intake where kind='REGISTER' and email=$1",[email]),1)
    assert.equal(await scalar("select count(*)::int from account_actions where email=$1",[email]),0)
    // Separate worker processes claim the same queue without duplicate tokens.
    const workerCode=`const {processAccountIntake}=await import(${JSON.stringify(intakePath)});await processAccountIntake();const {prisma}=await import(${JSON.stringify(prismaPath)});await prisma.$disconnect()`
    const workers=Array.from({length:2},()=>spawn(process.execPath,['--input-type=module','-e',workerCode],{env,cwd,stdio:'ignore'}))
    assert.deepEqual(await Promise.all(workers.map(w=>once(w,'exit').then(([n])=>n))),[0,0])
    assert.equal(await scalar("select count(*)::int from account_actions where kind='REGISTER' and email=$1",[email]),1)
    let original=await action('REGISTER',email)
    const firstToken=tokenFor(original)
    assert.equal(original.digest,createHash('sha256').update(firstToken).digest('hex'))
    assert.equal(await status(a,'/auth/register/verify',{token:firstToken}),204)
    assert.equal(await scalar('select count(*)::int from users where email=$1',[email]),0)
    assert.equal(await status(a,'/auth/register/verify',{token:'invalid'}),400)
    assert.equal(await status(a,'/auth/security/reset-password',{token:firstToken,password:pass}),400)
    assert.equal(await status(a,'/auth/register/complete',{token:firstToken,fullName:'Fictional',password:pass,role:'ADMIN'}),400)
    assert.equal(await status(a,'/auth/register/complete',{token:firstToken,fullName:'Fictional',password:pass,email:'other@example.test'}),400)
    // Even if a stored action's address were changed, the proof is bound to
    // its original normalized address and purpose.
    await db.query("update account_actions set email='changed@example.test' where id=$1",[original.id])
    assert.equal(await status(b,'/auth/register/verify',{token:firstToken}),400)
    await db.query('update account_actions set email=$1 where id=$2',[email,original.id])
    // Resend after cooldown; previous proof must remain usable.
    await db.query("update account_email_intake set requested_at=now()-interval '61 seconds' where kind='REGISTER' and email=$1",[email])
    await db.query("update account_actions set created_at=now()-interval '61 seconds' where id=$1",[original.id])
    assert.equal(await status(b,'/auth/register',{email},'192.0.2.20'),202)
    intake()
    const newer=await action('REGISTER',email),newerToken=tokenFor(newer)
    assert.notEqual(newerToken,firstToken)
    // Email-target exhaustion does not prevent use of a previously delivered
    // valid proof. The three initial calls and resend used four admissions.
    assert.equal(await status(b,'/auth/register',{email},'192.0.2.23'),202)
    assert.equal(await status(a,'/auth/register',{email},'192.0.2.24'),429)
    assert.equal(await status(a,'/auth/register/verify',{token:firstToken}),204)
    // Two valid distinct tokens and repeated completion cannot create two users.
    const completions=await Promise.all([request(a,'/auth/register/complete',{token:firstToken,fullName:'Fictional Patient',password:pass},'192.0.2.21'),
      request(b,'/auth/register/complete',{token:newerToken,fullName:'Fictional Patient',password:pass},'192.0.2.22')])
    assert.deepEqual(completions.map(r=>r.status).sort(),[201,400])
    const success=completions.find(r=>r.status===201),cookie=success.headers.get('set-cookie').split(';')[0]
    const patient=(await success.json()).user
    assert.equal(patient.role,'PATIENT');assert.equal(patient.email,email);assert.ok(patient.emailVerifiedAt)
    assert.equal(await scalar('select count(*)::int from users where email=$1',[email]),1)
    assert.equal(await scalar('select user_id from patient_profiles where id=$1',[hist]),null)
    assert.equal(await scalar('select patient_profile_id from appointments where id=$1',[appt]),hist)
    assert.notEqual(await scalar('select id from patient_profiles where user_id=$1',[patient.id]),hist)
    for(const token of [firstToken,newerToken])assert.equal(await status(b,'/auth/register/complete',{token,fullName:'Replay',password:pass}),400)
    const me=await fetch(a+'/auth/me',{headers:{cookie}});assert.equal(me.status,200)
    const clinical=await fetch(a+'/account/photos',{headers:{cookie}});assert.equal(clinical.status,403)

    // Seed prior patient addresses with the same fixture password hash
    // solely to compare fresh queue states independently of account existence.
    for(let i=0;i<12;i++)await db.query("insert into users(id,full_name,email,password_hash,role,updated_at,email_verified_at) select gen_random_uuid(),'Fictional Existing',$1,password_hash,'PATIENT',now(),now() from users where email=$2",['known-'+i+'@example.test',email])
    const registrationTiming={known:[],unused:[]},recoveryTiming={known:[],unused:[]}
    let regSignature,resetSignature
    for(let i=0;i<12;i++){
      for(const [label,address] of (i%2?[['unused','unused-'+i+'@example.test'],['known','known-'+i+'@example.test']]:[['known','known-'+i+'@example.test'],['unused','unused-'+i+'@example.test']])){
        let start=performance.now()
        const registration=await request(i%2?a:b,'/auth/register',{email:address},'198.51.100.'+(i+10))
        const sig=responseSignature(registration,await registration.text())
        registrationTiming[label].push(performance.now()-start)
        assert.equal(sig.status,202);assert.equal(sig.cookie,null);assert.equal(sig.location,null)
        if(!regSignature)regSignature=sig;else assert.deepEqual(sig,regSignature)
        start=performance.now()
        const recovery=await request(i%2?b:a,'/auth/security/forgot-password',{email:address},'203.0.113.'+(i+10))
        const rsig=responseSignature(recovery,await recovery.text())
        recoveryTiming[label].push(performance.now()-start)
        assert.equal(rsig.status,204);assert.equal(rsig.cookie,null);assert.equal(rsig.location,null)
        if(!resetSignature)resetSignature=rsig;else assert.deepEqual(rsig,resetSignature)
      }
    }
    assert.equal(await scalar("select count(*)::int from users where email like 'unused-%@example.test'"),0)
    // Worker delivery is mocked; existing accounts receive no signup token
    // or password reset from the registration request itself.
    intake()
    assert.equal(await scalar("select count(*)::int from account_actions where kind='ACCOUNT_ACCESS' and email like 'known-%@example.test' and digest is null"),12)
    assert.equal(await scalar("select count(*)::int from account_actions where kind='REGISTER' and email like 'known-%@example.test'"),0)
    assert.equal(await scalar("select count(*)::int from account_actions where kind='REGISTER' and email like 'unused-%@example.test'"),12)
    assert.equal(await scalar("select count(*)::int from account_actions where kind='RESET' and email like 'known-%@example.test'"),12)
    assert.equal(await scalar("select count(*)::int from account_actions where kind='RESET' and email like 'unused-%@example.test'"),0)
    const mailed=JSON.parse(run(`const {processAccountEmails}=await import(${JSON.stringify(mailPath)});const {prisma}=await import(${JSON.stringify(prismaPath)});let access=0,registration=0,reset=0;await processAccountEmails(100,async(id,message)=>{const action=await prisma.accountAction.findUniqueOrThrow({where:{id}});if(action.kind==='ACCOUNT_ACCESS'){if(message.text.includes('#token=')||!message.text.includes('/login'))throw Error('Access notification leaked token');access++}if(action.kind==='REGISTER'){if(!message.text.includes('/complete-registration#token='))throw Error('Registration link missing');registration++}if(action.kind==='RESET'){if(!message.text.includes('/reset-password#token='))throw Error('Reset link missing');reset++}return new Response(null,{status:202})});console.log(JSON.stringify({access,registration,reset}));await prisma.$disconnect()`))
    assert.equal(mailed.access,12);assert.equal(mailed.registration,12);assert.equal(mailed.reset,12)
    assert.equal(await scalar("select count(*)::int from users where email like 'unused-%@example.test'"),0)
    t.diagnostic(JSON.stringify({registrationMs:{known:timing(registrationTiming.known),unused:timing(registrationTiming.unused)},recoveryMs:{known:timing(recoveryTiming.known),unused:timing(recoveryTiming.unused)},equivalentStatusBodyAndHeaders:true,mockDelivery:mailed}))

    // Valid-looking distributed requests cannot overwrite accounts, nor
    // invalidate already-issued signup/reset links simply by resending.
    const ownerReset=await request(a,'/auth/security/forgot-password',{email},'203.0.113.50')
    assert.equal(ownerReset.status,204)
    intake()
    const oldReset=await action('RESET',email),resetToken=tokenFor(oldReset)
    assert.equal(await status(a,'/auth/register/verify',{token:resetToken}),400)
    await db.query("update account_email_intake set requested_at=now()-interval '61 seconds' where kind='RESET' and email=$1",[email])
    await db.query("update account_actions set created_at=now()-interval '61 seconds' where id=$1",[oldReset.id])
    assert.equal(await status(b,'/auth/security/forgot-password',{email},'203.0.113.51'),204)
    intake()
    const second=await action('RESET',email)
    assert.notEqual(second.id,oldReset.id)
    for(let i=0;i<6;i++)assert.equal(await status(i%2?a:b,'/auth/security/forgot-password',{email},'203.0.113.'+(52+i)),204)
    assert.equal(await status(a,'/auth/security/forgot-password',{email},'203.0.113.59'),429)
    assert.equal(await scalar('select state::text from account_actions where id=$1',[oldReset.id]),'PENDING')
    assert.equal(await status(b,'/auth/security/reset-password',{token:resetToken,password:'Fictional-new-password-2026'}),204)
    assert.equal((await fetch(a+'/auth/me',{headers:{cookie}})).status,401)
    assert.equal(await status(a,'/auth/security/reset-password',{token:tokenFor(second),password:pass}),400)
    assert.equal(await status(b,'/auth/login',{email,password:'Fictional-new-password-2026'}),200)
    // Reserve a valid signup proof, then exhaust the request IP budget on
    // another shared network with malformed requests. Login and completion
    // must remain available independently of the request bucket.
    const networkProof='network-proof@example.test'
    assert.equal(await status(a,'/auth/register',{email:networkProof},'198.51.100.90'),202)
    intake()
    const networkToken=tokenFor(await action('REGISTER',networkProof))
    for(let i=0;i<60;i++)assert.ok([400,429].includes(await status(i%2?a:b,'/auth/register',{email:'bad'},'198.51.100.91')))
    assert.equal(await status(b,'/auth/register',{email:'blocked-network@example.test'},'198.51.100.91'),429)
    assert.equal(await status(a,'/auth/login',{email,password:'Fictional-new-password-2026'},'198.51.100.91'),200)
    assert.equal(await status(b,'/auth/register/verify',{token:networkToken},'198.51.100.91'),204)
    assert.equal(await status(a,'/auth/register/complete',{token:networkToken,fullName:'Shared Network',password:pass},'198.51.100.91'),201)

    // Expired proof and an account created by another legitimate workflow
    // after issue must not create or alter an existing user, including ADMIN.
    const expiredEmail='expired-proof@example.test'
    assert.equal(await status(a,'/auth/register',{email:expiredEmail}),202);intake()
    const expired=await action('REGISTER',expiredEmail)
    await db.query('update account_actions set expires_at=now()-interval \'1 second\' where id=$1',[expired.id])
    assert.equal(await status(b,'/auth/register/verify',{token:tokenFor(expired)}),400)
    assert.equal(await status(b,'/auth/register/complete',{token:tokenFor(expired),fullName:'Expired',password:pass}),400)
    assert.equal(await scalar('select count(*)::int from users where email=$1',[expiredEmail]),0)
    const raceEmail='new-admin@example.test'
    assert.equal(await status(a,'/auth/register',{email:raceEmail}),202);intake()
    const stale=await action('REGISTER',raceEmail)
    const adminId=await scalar("insert into users(id,full_name,email,password_hash,role,updated_at) select gen_random_uuid(),'Fictional Admin',$1,password_hash,'ADMIN',now() from users where email=$2 returning id",[raceEmail,email])
    const before=await scalar("select md5(to_jsonb(u)::text) from users u where id=$1",[adminId])
    assert.equal(await status(a,'/auth/register/complete',{token:tokenFor(stale),fullName:'Takeover',password:pass}),400)
    assert.equal(await scalar("select md5(to_jsonb(u)::text) from users u where id=$1",[adminId]),before)
    assert.equal(await scalar('select count(*)::int from auth_sessions where user_id=$1',[adminId]),0)

    // Origin and malformed-request checks precede target allowance.
    const victim='malformed-target@example.test',slot=rateSlot('registrationAccount','email:'+victim)
    const budget=await scalar("select count(*)::int from rate_limit_buckets where policy='registrationAccount' and slot=$1",[slot])
    for(let i=0;i<3;i++)assert.equal(await status(a,'/auth/register',{email:victim,role:'ADMIN'},'192.0.2.'+(55+i)),400)
    assert.equal(await status(a,'/auth/register',{email:victim},'192.0.2.60',{origin:'https://untrusted.example.test'}),403)
    assert.equal(await scalar("select count(*)::int from rate_limit_buckets where policy='registrationAccount' and slot=$1",[slot]),budget)
    assert.equal(await scalar("select count(*)::int from account_email_intake where email=$1",[victim]),0)
    // A single failed account action must not block later queued addresses.
    const poison='poisoned-worker@example.test', healthy='healthy-worker@example.test'
    assert.equal(await status(a,'/auth/register',{email:poison},'192.0.2.69'),202)
    assert.equal(await status(a,'/auth/register',{email:healthy},'192.0.2.70'),202)
    await db.query("create function signup_fixture_fail() returns trigger language plpgsql as $$begin if NEW.email='poisoned-worker@example.test' then raise exception 'fixture only'; end if; return NEW; end$$")
    await db.query('create trigger signup_fixture_fail before insert on account_actions for each row execute function signup_fixture_fail()')
    try {
      intake()
      assert.equal(await scalar("select attempts from account_email_intake where email=$1 and kind='REGISTER'",[poison]),1)
      assert.equal(await scalar("select count(*)::int from account_actions where email=$1 and kind='REGISTER'",[poison]),0)
      assert.equal(await scalar("select count(*)::int from account_actions where email=$1 and kind='REGISTER'",[healthy]),1)
    } finally {
      await db.query('drop trigger signup_fixture_fail on account_actions')
      await db.query('drop function signup_fixture_fail()')
    }
    await db.query("update account_email_intake set due_at=now()-interval '1 second' where email=$1",[poison])
    intake()
    assert.equal(await scalar("select count(*)::int from account_actions where email=$1 and kind='REGISTER'",[poison]),1)

    // Bounded per-shard admission; a full shard fails closed without adding keys.
    const saturated='saturated-intake@example.test',shard=emailKey(saturated)[0]&63
    const occupied=await scalar("select count(*)::int from account_email_intake where kind='RESET' and shard=$1",[shard])
    assert.ok(occupied<128)
    for(let i=occupied;i<128;i++)await db.query("insert into account_email_intake(kind,email_digest,shard,email,language,requested_at,due_at,expires_at) values('RESET',$1,$2,$3,'en',now(),now(),now()+interval '15 minutes')",[randomBytes(32).toString('hex'),shard,'capacity-'+i+'@example.test'])
    const full=await request(a,'/auth/security/forgot-password',{email:saturated},'192.0.2.61')
    assert.equal(full.status,503);assert.equal((await full.json()).error.code,'EMAIL_BUSY')
    assert.equal(await scalar("select count(*)::int from account_email_intake where kind='RESET' and shard=$1",[shard]),128)
    await db.query("update account_email_intake set expires_at=now()-interval '1 second' where email like 'capacity-%@example.test'")
    intake()
    assert.ok(await scalar("select count(*)::int from account_email_intake where kind='RESET' and shard=$1",[shard])<128)
    await db.query('alter table account_email_intake rename to unavailable_intake_fixture')
    try {
      const failed=[]
      for(const address of [email,'fresh-unavailable@example.test']){
        const r=await request(a,'/auth/security/forgot-password',{email:address},'192.0.2.72')
        // The owner above already exhausted its recovery allowance; use
        // independent fresh known/unknown accounts to test queue failure.
        if(r.status===429)continue
        assert.equal(r.status,503);assert.equal(r.headers.get('retry-after'),'2')
        failed.push(await r.json())
      }
      const knownFailure=await request(b,'/auth/register',{email:'known-0@example.test'},'192.0.2.73')
      assert.equal(knownFailure.status,503)
      const unusedFailure=await request(b,'/auth/register',{email:'fresh-unavailable@example.test'},'192.0.2.73')
      assert.equal(unusedFailure.status,503)
      assert.deepEqual(await knownFailure.json(),await unusedFailure.json())
      assert.equal(failed.length,1)
      assert.equal(failed[0].error.code,'EMAIL_UNAVAILABLE')
    } finally {await db.query('alter table unavailable_intake_fixture rename to account_email_intake')}
    const disabled=await server({ACCOUNT_EMAIL_PROVIDER:'disabled'})
    const disabledAddress='disabled-delivery@example.test'
    assert.equal(await status(disabled,'/auth/register',{email:disabledAddress}),202)
    assert.equal(await status(disabled,'/auth/security/forgot-password',{email:disabledAddress}),204)
    assert.equal(await scalar('select count(*)::int from account_email_intake where email=$1',[disabledAddress]),0)
    const log=logs.join('')
    for(const value of [email,pass,firstToken,newerToken,resetToken,emailSecret,env.DATABASE_URL,cookie.split('=')[1]])assert.ok(!log.includes(value),'Sensitive fictional value found in application logs')
    t.diagnostic('Verified role/record ownership, one-time concurrent signup, replay/expiry/wrong purpose/email binding, existing-account preservation, resend-safe tokens, uniform responses, exact queue shard capacity and disabled provider')
  }finally{
    for(const child of children)if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}
    if(db)await db.end().catch(()=>{})
    if(container)docker('rm','-f',container)
    await rm(cwd,{recursive:true,force:true})
  }
})
