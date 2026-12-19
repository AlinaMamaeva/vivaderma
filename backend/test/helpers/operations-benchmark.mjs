// Disposable H5/H6 comparison. Set H6_BASELINE_INDEX to the absolute compiled
// H5 index.js. No developer configuration or database is inherited.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { Client } from 'pg'
import sharp from 'sharp'
const baseline=process.env.H6_BASELINE_INDEX
assert.ok(baseline?.startsWith('/') && baseline.endsWith('/backend/dist/index.js'))
const final=resolve('backend/dist/index.js');assert.notEqual(baseline,final)
const cwd=await realpath(await mkdtemp(join(tmpdir(),'vd-h6-bench-'))), name='vd-h6-bench-'+randomBytes(6).toString('hex'), password=randomBytes(32).toString('hex')
const hex=()=>randomBytes(32).toString('hex'), storage=join(cwd,'data','patient-photos'), origin='https://clinic.example.test', operationToken=hex()
await mkdir(storage,{mode:0o700,recursive:true})
const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',PATIENT_PHOTO_DIR:storage,PRIVATE_PHOTO_WRITES:'integrity-v1',AUTH_JWT_SECRET:hex(),RATE_LIMIT_SECRET:hex(),ADMIN_MFA_KEY:hex(),CORS_ORIGINS:origin,AUTH_COOKIE_SECURE:'true',ACCOUNT_EMAIL_PROVIDER:'disabled',SMS_WORKER_ENABLED:'false',OPERATIONS_TOKEN:operationToken}
const children=[];let container,db,cookie,photoPath
const docker=(...args)=>{const r=spawnSync('docker',args,{env:{...env,POSTGRES_PASSWORD:password,POSTGRES_DB:'h6_bench'},encoding:'utf8'});assert.equal(r.status,0,'disposable Docker command failed');return r.stdout.trim()}
const sql=async(q,args=[]) => (await db.query(q,args)).rows
const scalar=async(q,args=[])=>Object.values((await sql(q,args))[0])[0]
async function until(check,timeout=10000){const start=Date.now();while(Date.now()-start<timeout){try{const result=await check();if(result)return result}catch{}await wait(100)}assert.fail('startup/recovery timeout')}
async function server(module){
  const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(r=>reservation.close(r))
  const code=`const {monitorEventLoopDelay}=await import('node:perf_hooks'); const loop=monitorEventLoopDelay({resolution:10});loop.enable();let peak=process.memoryUsage().rss, cpu=process.cpuUsage();const sample=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss)},100);sample.unref();await import(${JSON.stringify(module)});process.on('message',()=>{const used=process.cpuUsage(cpu);process.send({p95:loop.percentile(95)/1e6,max:loop.max/1e6,rssMiB:peak/1048576,residentMiB:process.memoryUsage().rss/1048576,cpuMs:(used.user+used.system)/1000});loop.reset();peak=process.memoryUsage().rss;cpu=process.cpuUsage()});`
  const proc=spawn(process.execPath,['--input-type=module','-e',code],{cwd,env:{...env,BACKEND_HOST:'127.0.0.1',BACKEND_PORT:String(port)},stdio:['ignore','ignore','ignore','ipc']});children.push(proc)
  const base='http://127.0.0.1:'+port+'/api';await until(async()=> (await fetch(base+'/health',{signal:AbortSignal.timeout(1500)})).ok);return {base,proc}
}
async function stats(s){const done=once(s.proc,'message');s.proc.send('sample');return (await done)[0]}
async function stop(s){if(s.proc.exitCode!==null||s.proc.signalCode!==null)return;const ended=once(s.proc,'exit');if(s.proc.connected)s.proc.disconnect();s.proc.kill('SIGTERM');const [code]=await ended;assert.equal(code,0)}
const req=(base,path,body)=>fetch(base+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)})
const rounded=n=>+n.toFixed(2)
async function workload(servers,items,count,concurrency,paceMs=0){
  await sql('delete from rate_limit_buckets');const initialMetrics=await Promise.all(servers.map(stats))
  const connections={total:0,active:0,locks:0,limiter:0,monitoring:0,paymentLock:0};let sampling=true,samples=0
  const telemetry=(async()=>{while(sampling){const [row]=await sql(`select count(*)::int total,count(*) filter(where state='active')::int active,count(*) filter(where wait_event_type='Lock')::int locks,count(*) filter(where application_name='vivaderma-rate-limiter')::int limiter,count(*) filter(where application_name='vivaderma-operations')::int monitoring,count(*) filter(where application_name='vivaderma-payment-lock')::int "paymentLock" from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()`);for(const key of Object.keys(connections))connections[key]=Math.max(connections[key],row[key]);samples++;await wait(50)}})()
  let next=0;const statuses={},errors={},timings=[];const start=performance.now()
  try{await Promise.all(Array.from({length:concurrency},async()=>{for(;;){const i=next++;if(i>=count)return;if(paceMs)await wait(Math.max(0,start+Math.floor(i/concurrency)*paceMs-performance.now()));const item=items[i%items.length],server=servers[i%servers.length],t=performance.now();try{const r=await fetch(server.base+item.path,{headers:item.headers??{},signal:AbortSignal.timeout(10000)});statuses[r.status]=(statuses[r.status]??0)+1;if(r.ok)await r.arrayBuffer();else{const data=await r.json().catch(()=>({}));const label=typeof data.error?.code==='string'&&/^[A-Z_]+$/.test(data.error.code)?data.error.code:'OTHER';errors[label]=(errors[label]??0)+1}}catch(error){const label=error.name==='TimeoutError'?'timeout':'transport';statuses[label]=(statuses[label]??0)+1;errors[label]=(errors[label]??0)+1}timings.push(performance.now()-t)}}))}finally{sampling=false;await telemetry}
  const elapsed=performance.now()-start;timings.sort((a,b)=>a-b);const percentile=p=>rounded(timings[Math.min(timings.length-1,Math.ceil(count*p)-1)]);const metrics=await Promise.all(servers.map(stats))
  return {processes:servers.length,concurrency,count,completed:timings.length,statuses,errors,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:percentile(1),rps:rounded(count*1000/elapsed),peakConnections:connections,samples,loopP95Ms:rounded(Math.max(...metrics.map(m=>m.p95))),loopMaxMs:rounded(Math.max(...metrics.map(m=>m.max))),peakRssMiBPerProcess:rounded(Math.max(...metrics.map(m=>m.rssMiB))),maxRssGrowthMiB:rounded(Math.max(...metrics.map((m,i)=>m.residentMiB-initialMetrics[i].residentMiB))),cpuMsTotal:rounded(metrics.reduce((n,m)=>n+m.cpuMs,0))}
}
try{
  container=docker('run','--pull=never','-d','--name',name,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17');await until(()=>{try{return !!docker('exec',name,'pg_isready','-U','postgres','-h','127.0.0.1')}catch{return false}})
  const host=docker('port',name,'5432/tcp');assert.match(host,/^127\.0\.0\.1:\d+$/);assert.notEqual(host,'127.0.0.1:5432');env.DATABASE_URL='postgresql://postgres:'+password+'@'+host+'/h6_bench'
  assert.equal(spawnSync(resolve('node_modules/.bin/prisma'),['migrate','deploy','--config',resolve('backend/prisma.config.ts')],{cwd,env}).status,0);db=new Client({connectionString:env.DATABASE_URL});await db.connect();assert.equal(await scalar('select count(*)::int from _prisma_migrations'),23)
  const email='benchmark@example.test', pass='Fictional-'+hex().slice(0,24), modules=dirname(final)
  const seed=spawnSync(process.execPath,['--input-type=module','-e',`const {prisma}=await import(${JSON.stringify(join(modules,'config/database.js'))});const {hashPassword}=await import(${JSON.stringify(join(modules,'services/auth.js'))});await prisma.user.create({data:{email:${JSON.stringify(email)},fullName:'Fictional Benchmark',role:'PATIENT',emailVerifiedAt:new Date(),passwordHash:await hashPassword(${JSON.stringify(pass)}),patientProfile:{create:{}}}});await prisma.$disconnect()`],{cwd,env});assert.equal(seed.status,0)
  await sql("insert into messaging_verifications(patient_profile_id,linked_user_id,verified_at) select p.id,u.id,now() from patient_profiles p join users u on p.user_id=u.id where u.email=$1",[email]);await sql("insert into treatments(id,name,duration,is_active) values('h6-bench','Fictional Treatment',30,true)")
  const initial=await server(baseline);const login=await req(initial.base,'/auth/login',{email,password:pass});assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];await login.arrayBuffer()
  const noise=randomBytes(1600*1200*3), jpeg=await sharp(noise,{raw:{width:1600,height:1200,channels:3}}).jpeg({quality:85}).toBuffer();const form=new FormData();form.append('photo',new Blob([jpeg],{type:'image/jpeg'}),'fictional.jpg');form.append('angle','FRONT')
  const upload=await fetch(initial.base+'/account/photo-submissions',{method:'POST',headers:{origin,cookie},body:form,signal:AbortSignal.timeout(15000)});assert.equal(upload.status,201);photoPath='/account/photo-submissions/'+(await upload.json()).id+'/content';const photo=await fetch(initial.base+photoPath,{headers:{cookie}});assert.equal(photo.status,200);const size=(await photo.arrayBuffer()).byteLength;await stop(initial)
  console.log(JSON.stringify({fixtureImageBytes:size,postgresMaxConnections:await scalar("select current_setting('max_connections')::int"),historicalMigrations:23}))
  const authed={cookie};const mixed=[{path:'/treatments'},{path:'/appointments/availability?treatmentId=h6-bench'},{path:'/auth/me',headers:authed},{path:'/notifications',headers:authed},{path:photoPath,headers:authed},{path:'/shop/products'}]
  for(const plan of [{label:'H5',module:baseline,processes:2},{label:'H6',module:final,processes:2},{label:'H6',module:final,processes:4}]){
    const servers=await Promise.all(Array.from({length:plan.processes},()=>server(plan.module)))
    try{if(plan.label==='H6'){for(const s of servers){const r=await fetch(s.base+'/operations/health',{headers:{authorization:'Bearer '+operationToken}});assert.equal(r.status,200);assert.equal((await r.json()).telemetry.available,true)}}
      const p=plan.processes===2?4:6;const count=plan.processes===2?160:240
      const workerDelay=async()=>{
        if(plan.label!=='H6')return null
        const snapshots=await Promise.all(servers.map(async s=>{const response=await fetch(s.base+'/operations/health',{headers:{authorization:'Bearer '+operationToken}});assert.equal(response.status,200);return response.json()}))
        return Math.max(...snapshots.flatMap(snapshot=>Object.values(snapshot.workers).filter(Boolean).map(worker=>worker.maxScheduleDelayMs)))
      }
      for(let round=1;round<=(plan.processes===4?2:1);round++){
        const mix=await workload(servers,mixed,count,p,200);console.log(JSON.stringify({revision:plan.label,workload:'sustained mixed',round,...mix,workerScheduleDelayMaxMs:await workerDelay()}))
        const burst=await workload(servers,[mixed[4]],64,plan.processes*4);console.log(JSON.stringify({revision:plan.label,workload:'authenticated photo burst',round,...burst,workerScheduleDelayMaxMs:await workerDelay()}))
      }
      if(plan.label==='H6'&&plan.processes===4){
        const locker=new Client({connectionString:env.DATABASE_URL});await locker.connect();await locker.query('begin');await locker.query('lock table patient_photo_submissions in access exclusive mode')
        const s=servers[0], time=performance.now();let blocked, observedLocks, live, ready
        try {
          const pending=fetch(s.base+photoPath,{headers:{cookie},signal:AbortSignal.timeout(10000)})
          await wait(300);observedLocks=await scalar("select count(*)::int from pg_stat_activity where datname=current_database() and wait_event_type='Lock'")
          live=(await fetch(s.base+'/live')).status;ready=(await fetch(s.base+'/ready')).status
          blocked=await pending;const error=await blocked.json();assert.equal(error.error.code,'PHOTO_REFERENCE_UNAVAILABLE')
        } finally {await locker.query('rollback');await locker.end()}
        const elapsed=performance.now()-time
        const audit=await sql('select outcome from "AccessEvent" where correlation=$1 order by at',[blocked.headers.get('x-request-id')]);assert.deepEqual(audit.map(row=>row.outcome),['REQUESTED','FAILED'])
        const recovered=await fetch(s.base+photoPath,{headers:{cookie},signal:AbortSignal.timeout(10000)});await recovered.arrayBuffer()
        console.log(JSON.stringify({revision:'H6',workload:'deliberate photo-reference lock negative control',blockedStatus:blocked.status,code:'PHOTO_REFERENCE_UNAVAILABLE',auditOutcomes:audit.map(row=>row.outcome),elapsedMs:rounded(elapsed),observedLocks,liveStatus:live,readyStatus:ready,recoveredStatus:recovered.status}))
        assert.equal(blocked.status,503);assert.equal(recovered.status,200);assert.ok(observedLocks>=1)
      }
    }finally{await Promise.all(servers.map(stop))}
  }
}finally{for(const proc of children)if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGKILL');if(db)await db.end().catch(()=>{});if(container)docker('rm','-f',container);await rm(cwd,{recursive:true,force:true})}
