import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { Client } from 'pg'
import { createReceiptSigner, verifiedReceipt } from '../dist/operations/backup-receipt.js'
import { cachedProbe } from '../dist/operations/probe.js'
import { createPeriodicWorker, workerMetrics } from '../dist/operations/workers.js'

test('bounded dependency probes and single-flight workers drain with failure visibility', async () => {
  let finish; let calls = 0
  const probe = cachedProbe(() => { calls++; return new Promise(resolve => { finish = resolve }) }, 30, 25)
  assert.deepEqual(await Promise.all(Array.from({length: 20}, () => probe())), Array(20).fill(undefined))
  assert.equal(calls, 1)
  await probe(); await wait(35); await probe(); assert.equal(calls, 1)
  finish(true); await wait(1); assert.equal(await probe(), true)
  let complete; let workerCalls = 0
  const worker = createPeriodicWorker('payments', 1000, async () => { workerCalls++; return new Promise(resolve => { complete = resolve }) }, 'PAYMENT_RETRY')
  const running = worker.run(); await wait(1)
  assert.equal(worker.run(), running); assert.equal(workerCalls, 1); assert.equal(workerMetrics().payments.running, true)
  let drained = false; const stopped = worker.stop().then(() => { drained = true })
  await wait(1); assert.equal(drained, false); complete({failures: 2}); await stopped
  assert.equal(workerMetrics().payments.failures, 2); assert.equal(workerMetrics().payments.consecutiveFailures, 1)
  assert.equal(workerMetrics().payments.lastSuccessAt, null); assert.ok(workerMetrics().payments.lastCompletedAt)
  await worker.run(); assert.equal(workerCalls, 1)
  worker.start(); await wait(1); complete(); await worker.stop()
  assert.ok(workerMetrics().payments.lastSuccessAt); assert.equal(workerMetrics().payments.consecutiveFailures, 0)
})

test('isolated H6 readiness, privacy, backlog, database outage, crash recovery and financial coordination', async t => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'vd-h6-ops-')))
  const name = 'vd-h6-ops-' + randomBytes(6).toString('hex'), password = randomBytes(32).toString('hex')
  const hex = () => randomBytes(32).toString('hex')
  const token = hex(), canary = 'fictional-canary-' + hex(), origin = 'https://clinic.example.test'
  const storage = join(cwd, 'data', 'patient-photos'), backup = join(cwd, 'receipt.json')
  const signer=createReceiptSigner(randomBytes(32)), generation=hex()
  const signed={version:1,backup:signer.attest('backup',generation,new Date(Date.now()-2000).toISOString()),recovery:signer.attest('recovery',generation,new Date(Date.now()-1000).toISOString())}
  assert.ok(verifiedReceipt(signed,signer.publicKey))
  assert.equal(verifiedReceipt({...signed,recovery:signer.attest('recovery',hex())},signer.publicKey),undefined)
  assert.equal(verifiedReceipt({...signed,backup:{...signed.backup,at:new Date(Date.now()-3000).toISOString()}},signer.publicKey),undefined)
  await mkdir(storage, {mode: 0o700, recursive:true}); await writeFile(backup, JSON.stringify(signed),{mode:0o600})
  const env = {PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',AUTH_JWT_SECRET:hex(),ADMIN_MFA_KEY:hex(),RATE_LIMIT_SECRET:hex(),ACCOUNT_EMAIL_SECRET:hex(),ACCOUNT_EMAIL_PROVIDER:'disabled',ACCOUNT_EMAIL_APPROVED:'false',ACCOUNT_EMAIL_ORIGIN:origin,AUTH_COOKIE_SECURE:'true',CORS_ORIGINS:origin, OPERATIONS_TOKEN:token,OPERATIONS_BACKUP_STATUS_FILE:backup,OPERATIONS_BACKUP_PUBLIC_KEY:signer.publicKey,PATIENT_PHOTO_DIR:storage,PRIVATE_PHOTO_WRITES:'integrity-v1',SMS_WORKER_ENABLED:'false'}
  const children = [], logs = []
  let container, db, paused = false
  const modulePath = name => resolve('backend/dist/'+name+'.js')
  function docker(...args) {const r=spawnSync('docker',args,{env:{...env,POSTGRES_PASSWORD:password,POSTGRES_DB:'h6_probe'},encoding:'utf8'});assert.equal(r.status,0,'isolated Docker command');return r.stdout.trim()}
  const query = async (sql,args=[]) => {
    try { return (await db.query(sql,args)).rows }
    catch (error) { throw new Error('Disposable fixture query failed (' + (/^[A-Z0-9]{5}$/.test(error.code ?? '') ? error.code : 'UNKNOWN') + ')') }
  }
  const scalar = async (sql,args=[]) => Object.values((await query(sql,args))[0])[0]
  async function until(check, max=15000) {const start=Date.now();while(Date.now()-start<max){try{const result=await check();if(result)return result}catch{}await wait(150)}assert.fail('bounded condition did not recover')}
  function child(code, extra={}) {const proc=spawn(process.execPath,['--input-type=module','-e',code],{cwd,env:{...env,...extra},stdio:['ignore','pipe','pipe','ipc']});children.push(proc);for(const stream of [proc.stdout,proc.stderr])stream.on('data',chunk=>logs.push(chunk.toString()));return proc}
  async function message(proc) {return (await Promise.race([once(proc,'message'),once(proc,'exit').then(()=>assert.fail('child exited before checkpoint'))]))[0]}
  async function stop(proc, signal='SIGTERM') {if(proc.exitCode!==null||proc.signalCode!==null)return;const ended=once(proc,'exit');proc.kill(signal);return (await ended)[0]}
  async function server(extra={}) {
    const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve))
    const proc=spawn(process.execPath,[modulePath('index')],{cwd,env:{...env,BACKEND_HOST:'127.0.0.1',BACKEND_PORT:String(port),...extra},stdio:['ignore','pipe','pipe']})
    children.push(proc);for(const stream of [proc.stdout,proc.stderr])stream.on('data',chunk=>logs.push(chunk.toString()))
    const base='http://127.0.0.1:'+port+'/api';await until(async()=> (await fetch(base+'/live',{signal:AbortSignal.timeout(2000)})).status===200)
    return {proc,base}
  }
  const get=(s,path,authorization)=>fetch(s.base+path,{headers:authorization?{authorization}:{},signal:AbortSignal.timeout(5000)})
  const ops=async s=>{const r=await get(s,'/operations/health','Bearer '+token);assert.equal(r.status,200);return r.json()}
  try {
    container=docker('run','--pull=never','-d','--name',name,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17')
    await until(()=>{try{return !!docker('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres')}catch{return false}})
    const host=docker('port',container,'5432/tcp');assert.match(host,/^127\.0\.0\.1:\d+$/);assert.notEqual(host,'127.0.0.1:5432');env.DATABASE_URL='postgresql://postgres:'+password+'@'+host+'/h6_probe'
    assert.equal(spawnSync(resolve('node_modules/.bin/prisma'),['migrate','deploy','--config',resolve('backend/prisma.config.ts')],{cwd,env}).status,0)
    db=new Client({connectionString:env.DATABASE_URL});await db.connect();assert.equal(await scalar('select count(*)::int from _prisma_migrations'),23)
    // Backlog test uses disabled delivery. Pending timestamps are fictional.
    await query("insert into account_email_intake(kind,email_digest,shard,email,language,requested_at,due_at,expires_at) values('REGISTER',$1,0,$2,'en',now()-interval '3 minutes',now()-interval '2 minutes',now()+interval '10 minutes')",[hex(),canary+'@example.test'])
    const s=await server();const other=await server({OPERATIONS_TOKEN:''})
    assert.deepEqual(await (await get(s,'/live')).json(),{status:'ok'});assert.deepEqual(await (await get(s,'/ready')).json(),{status:'ready'})
    assert.deepEqual(await (await get(s,'/health')).json(),{status:'ok',database:'connected'})
    for(const auth of [undefined,'Bearer '+hex(),'Bearer '+canary])assert.equal((await get(s,'/operations/health',auth)).status,404)
    assert.equal((await get(other,'/operations/health','Bearer '+token)).status,404)
    // Real signed fictional OWNER, lower-privilege, revoked and expired
    // session cookies are not monitoring credentials, and monitoring must
    // never refresh an administrator session's activity timestamp.
    const seed=child(`const {prisma}=await import(${JSON.stringify(modulePath('config/database'))});const {signSession}=await import(${JSON.stringify(modulePath('services/auth'))});const {seal}=await import(${JSON.stringify(modulePath('services/staff-crypto'))});const {randomUUID}=await import('node:crypto');const now=new Date();const rows=[];for(const descriptor of ['OWNER','RECEPTIONIST','revoked','expired']){const role=descriptor==='RECEPTIONIST'?'RECEPTIONIST':'OWNER';const u=await prisma.user.create({data:{fullName:'Fictional Monitor',email:descriptor.toLowerCase()+'@example.test',passwordHash:'x'.repeat(60),role:'ADMIN'}});await prisma.staffAccess.create({data:{userId:u.id,role,secret:seal(u.id,'JBSWY3DPEHPK3PXP')}});const session=await prisma.authSession.create({data:{userId:u.id,staffVersion:0,mfaAt:now,activityAt:now,expiresAt:new Date(Date.now()+(descriptor==='expired'?-1000:600000))}});const token=await signSession(u.id,session.id,Math.floor(Date.now()/1000)+600,true);if(descriptor==='revoked')await prisma.authSession.delete({where:{id:session.id}});rows.push({descriptor,cookie:'__Host-vivaderma-session='+token,id:session.id})}process.send(rows);await prisma.$disconnect();process.disconnect()`)
    const sessions=await message(seed);await once(seed,'exit')
    const owner=sessions.find(x=>x.descriptor==='OWNER'), beforeActivity=await scalar('select "activityAt"::text from auth_sessions where id=$1',[owner.id])
    for(const item of sessions){const sessionResponse=await fetch(s.base+'/auth/me',{headers:{cookie:item.cookie}});assert.equal(sessionResponse.status,['revoked','expired'].includes(item.descriptor)?401:200);const onlySession=await fetch(s.base+'/operations/health',{headers:{cookie:item.cookie}});assert.equal(onlySession.status,404);assert.equal(onlySession.headers.get('cache-control'),'no-store')}
    assert.equal((await fetch(s.base+'/operations/health',{headers:{cookie:owner.cookie,authorization:'Bearer '+token}})).status,200)
    assert.equal(await scalar('select "activityAt"::text from auth_sessions where id=$1',[owner.id]),beforeActivity)
    const preflight=await fetch(s.base+'/operations/health',{method:'OPTIONS',headers:{origin,'Access-Control-Request-Method':'GET'}});assert.equal(preflight.headers.get('cache-control'),'no-store')

    await get(s,'/'+canary+'?email='+canary).then(r=>r.arrayBuffer())
    const first=await ops(s);assert.equal(first.telemetry.available,true);assert.equal(first.telemetry.queues.registration.pending,1);assert.ok(first.telemetry.queues.registration.oldestPendingAgeSeconds>=170)
    assert.equal(first.backup.latestBackupWasRecovered,true);assert.equal(first.pools.application.max,10);assert.equal(first.pools.limiter.max,4);assert.equal(first.pools.monitoring.max,1);assert.equal(first.pools.payment.max,1)
    assert.ok(first.process.requests.responses.clientError>=4);assert.ok(first.workers.payments.runs>=1);assert.equal(first.process.requests.latencyMs.bounds.length,10);assert.equal(first.process.requests.latencyMs.counts.length,11);assert.equal(Object.keys(first.workers).length,7)
    for(const sensitive of [canary,token,password,env.AUTH_JWT_SECRET,env.ACCOUNT_EMAIL_SECRET,storage,backup,env.DATABASE_URL])assert.ok(!JSON.stringify(first).includes(sensitive))
    // Negative control: missing storage makes readiness fail; liveness and
    // legacy database probe stay available. Original directory identity restored.
    await rename(storage,storage+'-away');await wait(2100)
    const missing=await get(s,'/ready');assert.equal(missing.status,503);assert.deepEqual(await missing.json(),{status:'unavailable'});assert.equal((await get(s,'/live')).status,200);assert.equal((await get(s,'/health')).status,200)
    await rename(storage+'-away',storage);await until(async()=>(await get(s,'/ready')).status===200)
    // A temporarily unavailable database must not restart the process. The
    // same listener recovers; liveness is independent of readiness.
    docker('pause',container);paused=true;await wait(1100)
    const floodStart=performance.now();const flood=await Promise.all(Array.from({length:80},(_,i)=>get(s,i%2?'/ready':'/health')));assert.ok(flood.every(r=>r.status===503));const healthFloodMs=Math.round(performance.now()-floodStart);assert.ok(healthFloodMs<2500);await Promise.all(flood.map(r=>r.arrayBuffer()))
    const protectedFlood=await Promise.all(Array.from({length:16},()=>get(s,'/operations/health','Bearer '+token)));assert.ok(protectedFlood.every(r=>[200,503].includes(r.status)));await Promise.all(protectedFlood.map(r=>r.arrayBuffer()))
    await wait(1100)

    const began=performance.now();const unavailable=await get(s,'/ready');const duration=performance.now()-began;assert.equal(unavailable.status,503);assert.ok(duration<1800);assert.equal((await get(s,'/live')).status,200)
    docker('unpause',container);paused=false;await until(async()=>(await get(s,'/ready')).status===200,20000);assert.equal(s.proc.exitCode,null)
    // Test a telemetry-specific lock without consuming the core or limiter
    // pool. Wait for the cache so the lock affects the next sample.
    await writeFile(backup, JSON.stringify({version:1,backup:{...signed.backup,at:canary},recovery:null}))
    await query('begin');await query('lock table account_email_intake in access exclusive mode');await wait(15000)
    const blocked=await ops(s);assert.equal(blocked.telemetry.available,false);assert.equal(blocked.backup.available,false);assert.equal((await get(s,'/live')).status,200);assert.equal((await get(s,'/ready')).status,200)
    await query('rollback');assert.equal((await get(s,'/treatments')).status,200)
    await query('begin');await query('lock table rate_limit_buckets in access exclusive mode');await wait(1100)
    assert.equal((await get(s,'/ready')).status,503);assert.equal((await get(s,'/health')).status,200);assert.equal((await get(s,'/live')).status,200);await query('rollback')
    await until(async()=>(await get(s,'/ready')).status===200)

    assert.equal(await stop(other.proc),0)
    const badConfig=await server({NODE_ENV:'production',RATE_LIMIT_SECRET:env.AUTH_JWT_SECRET.toUpperCase()});assert.equal((await get(badConfig,'/live')).status,200);assert.equal((await get(badConfig,'/ready')).status,503);assert.equal(await stop(badConfig.proc),0)
    // Cross-process nonblocking lock: holder crashes, contender skips, then
    // acquires on a new connection after PostgreSQL releases the dead session.
    const lock=modulePath('operations/payment-lock')
    const holder=child(`const {withPaymentMaintenanceLock}=await import(${JSON.stringify(lock)});await withPaymentMaintenanceLock(async()=>{process.send('held');await new Promise(()=>{})})`)
    assert.equal(await message(holder),'held')
    const competitor=()=>child(`const {withPaymentMaintenanceLock,closePaymentPool}=await import(${JSON.stringify(lock)});const result=await withPaymentMaintenanceLock(async()=>true);process.send(result===true?'acquired':'skipped');await closePaymentPool();process.disconnect()`)
    let contender=competitor();assert.equal(await message(contender),'skipped');await once(contender,'exit')
    await stop(holder,'SIGKILL');await until(async()=>{const c=competitor(),result=await message(c);await once(c,'exit');return result==='acquired'})
    // A severed advisory-lock session must fence later work in the surviving
    // process rather than allowing the rest of its financial batch to run.
    const fenced=child(`const {withPaymentMaintenanceLock,closePaymentPool}=await import(${JSON.stringify(lock)});try{await withPaymentMaintenanceLock(async check=>{process.send('held');await new Promise(resolve=>process.once('message',resolve));await check();process.send('unsafe')})}catch{process.send('fenced')}finally{await closePaymentPool();process.disconnect()}`)
    assert.equal(await message(fenced),'held')
    assert.equal(await scalar("select pg_terminate_backend(pid) from pg_locks where locktype='advisory' and classid=740923 and objid=1 and granted"),true)
    const fencedResult=message(fenced);fenced.send('continue');assert.equal(await fencedResult,'fenced');await once(fenced,'exit')
    // Crash after mock account-email sender accepted the durable action but
    // before the job could be marked sent. Reclaim only after lease deadline;
    // the provider idempotency input is identical on retry (never real email).
    const accountEmail=modulePath('services/account-email'), prisma=modulePath('config/database')
    const emailAction=await scalar("insert into account_actions(id,kind,email,language,state,expires_at,created_at) values(gen_random_uuid(),'ACCOUNT_ACCESS',$1,'en','PENDING',now()+interval '20 minutes',now()) returning id",[canary+'@example.test'])
    await query("insert into account_email_jobs(action_id,status,due_at) values($1,'PENDING',now())",[emailAction])
    const crash=child(`const {processAccountEmails}=await import(${JSON.stringify(accountEmail)});await processAccountEmails(1,async(id)=>{process.send(id);await new Promise(()=>{})})`,{ACCOUNT_EMAIL_PROVIDER:'mock'})
    const firstDelivery=await message(crash);assert.ok(firstDelivery===emailAction,'wrong fictional action claimed');await stop(crash,'SIGKILL')
    assert.equal(await scalar('select status from account_email_jobs where action_id=$1',[emailAction]),'PROCESSING')
    await query("update account_email_jobs set due_at=now()-interval '1 second' where action_id=$1",[emailAction])
    const retry=child(`const {processAccountEmails}=await import(${JSON.stringify(accountEmail)});const {prisma}=await import(${JSON.stringify(prisma)});await processAccountEmails(1,async(id)=>{process.send(id);return new Response(null,{status:202})});await prisma.$disconnect();process.disconnect()`,{ACCOUNT_EMAIL_PROVIDER:'mock'})
    assert.ok(await message(retry)===firstDelivery,'fictional retry identity changed');await once(retry,'exit');assert.equal(await scalar('select status from account_email_jobs where action_id=$1',[emailAction]),'SENT')
    assert.equal(await scalar('select attempts from account_email_jobs where action_id=$1',[emailAction]),2)
    // A stale callback sending lease must be quarantined as ambiguous, never resent.
    const callback=await scalar("insert into customer_requests(id,kind,name,email,phone,callback_status) values(gen_random_uuid(),'callback','Fictional',$1,'2025550100','PENDING') returning id",[canary+'@example.test'])
    await query("insert into callback_notifications(request_id,channel,delivery_state,attempts,next_attempt_at,policy_hash,delivery_key) values($1,'email','SENDING',1,now()-interval '1 second',$2,gen_random_uuid())",[callback,hex()])
    await until(async()=>await scalar('select delivery_state::text from callback_notifications where request_id=$1',[callback])==='AMBIGUOUS')
    const observer=await server();const later=await ops(observer);assert.equal(later.telemetry.available,true);assert.ok(later.telemetry.queues.callbacks.quarantined>=1);assert.equal(later.telemetry.queues.registration.pending,first.telemetry.queues.registration.pending);assert.ok(later.process.requests.total<first.process.requests.total);assert.equal(Object.keys(later.workers).length,7);assert.equal(await stop(observer.proc),0)
    const stopped=await stop(s.proc);assert.equal(stopped,0)
    await assert.rejects(fetch(s.base+'/live',{signal:AbortSignal.timeout(1000)}))
    const joined=logs.join('');for(const sensitive of [canary,token,password,env.AUTH_JWT_SECRET,env.ACCOUNT_EMAIL_SECRET,storage,backup,env.DATABASE_URL,firstDelivery])assert.ok(!joined.includes(sensitive),'sensitive canary in logs')
    t.diagnostic(JSON.stringify({databaseReadinessTimeoutMs:Math.round(duration),sessionIsolation:true,healthFloodBounded:true,healthFloodMs,limiterReadiness:true,backlogDetected:true,storageNegativeControl:true,telemetryLockNegativeControl:true,lockCrashRecovery:true,lockLossFenced:true,stableRetryKey:true,callbackAmbiguous:true,gracefulExit:true,privacyCanariesExcluded:true}))
  } finally {
    if(paused)docker('unpause',container)
    for(const proc of children)if(proc.exitCode===null&&proc.signalCode===null)await stop(proc,'SIGKILL')
    if(db)await db.end().catch(()=>{});if(container)docker('rm','-f',container);await rm(cwd,{recursive:true,force:true})
  }
})
