import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer, createConnection } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { Client } from 'pg'
import sharp from 'sharp'

// Real index, fictional accounts and images, random-port PostgreSQL. No main
// configuration is inherited; no external provider is used.
test('reference timeout attribution, active HTTP/worker draining, forced deadline and restart', async t => {
  const cwd=await realpath(await mkdtemp(join(tmpdir(),'vd-h6-review-'))), name='vd-h6-review-'+randomBytes(6).toString('hex'), secret=()=>randomBytes(32).toString('hex')
  const databasePassword=secret(), password='Fictional-'+secret().slice(0,32), email='h6-review@example.test', origin='https://clinic.example.test', storage=join(cwd,'data','patient-photos')
  await mkdir(storage,{recursive:true,mode:0o700})
  const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',PATIENT_PHOTO_DIR:storage,PRIVATE_PHOTO_WRITES:'integrity-v1',AUTH_JWT_SECRET:secret(),RATE_LIMIT_SECRET:secret(),ADMIN_MFA_KEY:secret(),AUTH_COOKIE_SECURE:'true',CORS_ORIGINS:origin,ACCOUNT_EMAIL_PROVIDER:'disabled',ACCOUNT_EMAIL_SECRET:secret(),ACCOUNT_EMAIL_ORIGIN:origin,SMS_WORKER_ENABLED:'false'}
  const modulePath=n=>resolve('backend/dist/'+n+'.js'), children=[], logs=[];let container,db,locker,paused=false
  function docker(...args){const result=spawnSync('docker',args,{env:{...env,POSTGRES_PASSWORD:databasePassword,POSTGRES_DB:'h6_review'},encoding:'utf8'});assert.equal(result.status,0,'disposable Docker operation failed');return result.stdout.trim()}
  const query=async(q,args=[])=>{try{return (await db.query(q,args)).rows}catch{assert.fail('Disposable fixture query failed')}}
  const scalar=async(q,args=[])=>Object.values((await query(q,args))[0])[0]
  async function until(check,deadline=10000){const start=Date.now();while(Date.now()-start<deadline){try{const result=await check();if(result)return result}catch{}await wait(75)}assert.fail('bounded condition failed')}
  async function start(extra={}){
    const reserved=createServer();reserved.listen(0,'127.0.0.1');await once(reserved,'listening');const port=reserved.address().port;await new Promise(r=>reserved.close(r))
    const proc=spawn(process.execPath,[modulePath('index')],{cwd,env:{...env,BACKEND_PORT:String(port),BACKEND_HOST:'127.0.0.1',...extra},stdio:['ignore','pipe','pipe']});children.push(proc);for(const stream of [proc.stdout,proc.stderr])stream.on('data',chunk=>logs.push(chunk.toString()))
    const base='http://127.0.0.1:'+port+'/api';await until(async()=>(await fetch(base+'/live')).ok);return {proc,port,base}
  }
  function stop(s){const ended=once(s.proc,'exit');s.proc.kill('SIGTERM');return ended}
  async function lock(table){locker=new Client({connectionString:env.DATABASE_URL});await locker.connect();await locker.query('begin');await locker.query('lock table '+table+' in access exclusive mode')}
  async function release(){if(locker){await locker.query('rollback');await locker.end();locker=undefined}}
  async function waiting(table){return until(()=>scalar("select count(*)::int from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like $1",['%'+table+'%']))}
  const jsonPost=(s,path,data)=>fetch(s.base+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)})
  const upload=async(s,cookie,bytes,signal=AbortSignal.timeout(12000))=>{const form=new FormData();form.append('photo',new Blob([bytes],{type:'image/jpeg'}),'synthetic.jpg');form.append('angle','FRONT');return fetch(s.base+'/account/photo-submissions',{method:'POST',headers:{origin,cookie},body:form,signal})}
  try{
    container=docker('run','--pull=never','-d','--name',name,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17');await until(()=>{try{return !!docker('exec',name,'pg_isready','-h','127.0.0.1','-U','postgres')}catch{return false}})
    const host=docker('port',name,'5432/tcp');assert.match(host,/^127\.0\.0\.1:\d+$/);assert.notEqual(host,'127.0.0.1:5432');env.DATABASE_URL='postgresql://postgres:'+databasePassword+'@'+host+'/h6_review'
    assert.equal(spawnSync(resolve('node_modules/.bin/prisma'),['migrate','deploy','--config',resolve('backend/prisma.config.ts')],{cwd,env}).status,0)
    db=new Client({connectionString:env.DATABASE_URL});await db.connect()
    const fixture=spawnSync(process.execPath,['--input-type=module','-e',`const {prisma}=await import(${JSON.stringify(modulePath('config/database'))});const {hashPassword}=await import(${JSON.stringify(modulePath('services/auth'))});await prisma.user.create({data:{email:${JSON.stringify(email)},fullName:'Fictional Review',role:'PATIENT',emailVerifiedAt:new Date(),passwordHash:await hashPassword(${JSON.stringify(password)}),patientProfile:{create:{}}}});const {readPhotoReference}=await import(${JSON.stringify(modulePath('services/patient-photos'))});const {Prisma}=await import(${JSON.stringify(modulePath('generated/prisma/client'))});let rejected=0;for(const value of [new Error('Query read timeout'),Object.assign(new Error('Arbitrary database error'),{clientVersion:Prisma.prismaVersion.client})]){try{await readPhotoReference(()=>Promise.reject(value))}catch(e){if(e===value)rejected++}}if(rejected!==2)throw Error('negative control misclassified');await prisma.$disconnect()`],{cwd,env});assert.equal(fixture.status,0)
    const user=await scalar('select id from users where email=$1',[email]);await query('insert into messaging_verifications(patient_profile_id,linked_user_id,verified_at) select id,user_id,now() from patient_profiles where user_id=$1',[user])
    const a=await start();const login=await jsonPost(a,'/auth/login',{email,password});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];await login.arrayBuffer()
    const image=await sharp({create:{width:120,height:100,channels:3,background:'#acd'}}).jpeg().toBuffer()
    const submitted=await upload(a,cookie,image);assert.equal(submitted.status,201);const id=(await submitted.json()).id;const path='/account/photo-submissions/'+id+'/content'
    const photo=()=>fetch(a.base+path,{headers:{cookie},signal:AbortSignal.timeout(12000)})
    await lock('patient_photo_submissions');const began=performance.now();const blocked=photo();await waiting('patient_photo_submissions')
    const [shape]=await query("select count(*) filter(where query like '%patient_photo_submissions%' and wait_event_type='Lock')::int photo,count(*) filter(where query like '%auth_sessions%' and wait_event_type='Lock')::int authentication,count(*) filter(where query like '%AccessEvent%' and wait_event_type='Lock')::int audit from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()")
    const result=await blocked;const timeoutMs=Math.round(performance.now()-began);assert.equal(result.status,503);assert.equal((await result.json()).error.code,'PHOTO_REFERENCE_UNAVAILABLE');assert.equal(shape.photo,1);assert.equal(shape.authentication,0);assert.equal(shape.audit,0)
    const audit=await query('select outcome from "AccessEvent" where correlation=$1 order by at',[result.headers.get('x-request-id')]);assert.deepEqual(audit.map(r=>r.outcome),['REQUESTED','FAILED']);assert.ok(timeoutMs<5000)
    await release();const recovered=await photo();assert.equal(recovered.status,200);await recovered.arrayBuffer()
    // Live download is already admitted when SIGTERM stops new admissions.
    await lock('patient_photo_submissions');const pending=photo();await waiting('patient_photo_submissions');const drain=stop(a);await wait(150);await release();const finished=await pending;assert.equal(finished.status,200);await finished.arrayBuffer();assert.equal((await drain)[0],0)
    // A disconnected upload must still finish its transaction and audit with
    // pools open, even when server.close has no remaining live HTTP socket.
    const b=await start();const image2=await sharp({create:{width:120,height:100,channels:3,background:'#caa'}}).jpeg().toBuffer();const count=await scalar('select count(*)::int from patient_photo_submissions')
    await lock('patient_photo_submissions');const controller=new AbortController();const disconnected=upload(b,cookie,image2,controller.signal).catch(()=>null);await waiting('patient_photo_submissions');controller.abort();const draining=stop(b);await wait(150);await release();await disconnected;assert.equal((await draining)[0],0);assert.equal(await scalar('select count(*)::int from patient_photo_submissions'),count+1)
    // In-progress login can finish its durable session on graceful drain.
    const c=await start();await lock('auth_sessions');const signing=jsonPost(c,'/auth/login',{email,password});await waiting('auth_sessions');const loginDrain=stop(c);await wait(150);await release();const signed=await signing;assert.equal(signed.status,200);await signed.arrayBuffer();assert.equal((await loginDrain)[0],0)
    // Account email cycle waits on its DB work. Stopping prevents new send;
    // durable pending action resumes under mock delivery on replacement.
    const action=await scalar("insert into account_actions(id,kind,email,language,state,expires_at,created_at) values(gen_random_uuid(),'ACCOUNT_ACCESS',$1,'en','PENDING',now()+interval '20 minutes',now()) returning id",[email]);await query("insert into account_email_jobs(action_id,status,due_at) values($1,'PENDING',now())",[action]);await lock('account_email_jobs');const d=await start({ACCOUNT_EMAIL_PROVIDER:'mock'});await waiting('account_email_jobs');const emailDrain=stop(d);await wait(150);await release();assert.equal((await emailDrain)[0],0)
    const sms=await scalar("insert into sms_jobs(id,user_id,event,event_key,resource_id,phone_suffix,mode,consent_at,due_at,status,created_at) values(gen_random_uuid(),$1,'APPOINTMENT_REMINDER',$2,$3,'0100','mock',now(),now(),'PENDING',now()) returning id",[user,randomUUID(),randomUUID()]);await lock('sms_jobs');const e=await start({ACCOUNT_EMAIL_PROVIDER:'mock',SMS_PROVIDER:'mock',SMS_ENABLED:'true',SMS_WORKER_ENABLED:'true'});await waiting('sms_jobs');const smsDrain=stop(e);await wait(150);await release();assert.equal((await smsDrain)[0],0)
    const resumed=await start({ACCOUNT_EMAIL_PROVIDER:'mock',SMS_PROVIDER:'mock',SMS_ENABLED:'true',SMS_WORKER_ENABLED:'true'});await until(async()=>await scalar('select status from account_email_jobs where action_id=$1',[action])==='SENT');await until(async()=>await scalar('select status::text from sms_jobs where id=$1',[sms])==='CANCELLED');assert.equal((await stop(resumed))[0],0)
    // Actual scheduled financial reconciliation is holding its session lock
    // while the reservation SQL is blocked; graceful drain releases the lock.
    await lock('shop_orders');const f=await start();await waiting('shop_orders');assert.equal(await scalar("select count(*)::int from pg_locks where locktype='advisory' and classid=740923 and objid=1 and granted"),1);const moneyDrain=stop(f);await wait(150);await release();assert.equal((await moneyDrain)[0],0);assert.equal(await scalar("select count(*)::int from pg_locks where locktype='advisory' and classid=740923 and objid=1 and granted"),0)
    // Temporary database disconnect at termination. Resume the disposable DB
    // before the drain deadline and prove a fresh instance becomes ready.
    const g=await start();docker('pause',container);paused=true;await wait(100);const outageDrain=stop(g);await wait(350);docker('unpause',container);paused=false;assert.equal((await outageDrain)[0],0)
    const h=await start();await until(async()=>(await fetch(h.base+'/ready')).status===200)
    // An unfinished HTTP body keeps a connection open. The real 30-second
    // deadline must force nonzero termination, without automatic replay.
    const socket=createConnection({host:'127.0.0.1',port:h.port});socket.on('error',()=>{});await once(socket,'connect');socket.write(`POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Length: 100\r\nConnection: keep-alive\r\n\r\n{`);await wait(120)
    const forcedStart=performance.now();const forced=stop(h);const [code]=await forced;const forcedMs=Math.round(performance.now()-forcedStart);socket.destroy();assert.equal(code,1);assert.ok(forcedMs>=29000&&forcedMs<34000);assert.ok(logs.join('').includes('SHUTDOWN_TIMEOUT'))
    const fresh=await start();await until(async()=>(await fetch(fresh.base+'/ready')).status===200);assert.equal((await fetch(fresh.base+path,{headers:{cookie}})).status,200);assert.equal((await stop(fresh))[0],0)
    for(const marker of [databasePassword,password,email,env.AUTH_JWT_SECRET,env.ACCOUNT_EMAIL_SECRET,cookie,storage,id])assert.ok(!logs.join('').includes(marker),'protected fixture marker in application diagnostics')
    t.diagnostic(JSON.stringify({exactOperation:'patientPhotoSubmission.findFirst',blockedWaiters:shape,timeoutMs,auditOutcomes:audit.map(r=>r.outcome),http503:true,recovered:true,downloadDrain:true,abortedUploadDrain:true,authDrain:true,emailRecovery:true,smsRecovery:true,paymentDrain:true,outageDrain:true,forcedShutdownMs:forcedMs,restart:true}))
  }finally{if(paused)docker('unpause',container);await release().catch(()=>{});for(const proc of children)if(proc.exitCode===null&&proc.signalCode===null){const ended=once(proc,'exit');proc.kill('SIGKILL');await ended}if(db)await db.end().catch(()=>{});if(container)docker('rm','-f',container);await rm(cwd,{recursive:true,force:true})}
})
