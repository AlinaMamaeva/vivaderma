// Run from the H5 worktree after building both revisions.
// H5_BASELINE_APP is the absolute path of the reviewed baseline backend/dist/app.js.
// Only the disposable database started here is migrated or written.
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, realpath, rm, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { createRequire } from 'node:module'
import { Client } from 'pg'
const sharp = createRequire(resolve('package.json'))('sharp')
assert.ok(process.env.H5_BASELINE_APP?.startsWith('/'), 'Set H5_BASELINE_APP to the compiled baseline application module.')
const modules=[resolve(process.env.H5_BASELINE_APP),resolve('backend/dist/app.js')]
assert.notEqual(modules[0],modules[1])
const baselineConfig=resolve(dirname(modules[0]),'../prisma.config.ts')
const cwd=await mkdtemp(join(tmpdir(),'vd-h5-bench-'))
const name='vd-h5-bench-'+randomBytes(6).toString('hex'), password=randomBytes(32).toString('hex')
const origin='https://clinic.example.test', secret=randomBytes(32).toString('hex')
const storage=join(await realpath(cwd),'data','patient-photos')
await mkdir(storage,{mode:0o700,recursive:true})
const env={PATIENT_PHOTO_DIR:storage,PRIVATE_PHOTO_WRITES:'integrity-v1',PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',
  AUTH_JWT_SECRET:secret,RATE_LIMIT_SECRET:secret,ADMIN_MFA_KEY:randomBytes(32).toString('hex'),CORS_ORIGINS:origin,ACCOUNT_EMAIL_PROVIDER:'mock',ACCOUNT_EMAIL_APPROVED:'false',ACCOUNT_EMAIL_ORIGIN:origin,ACCOUNT_EMAIL_SECRET:randomBytes(32).toString('hex')}
const children=[]
let container,db
function docker(...args){
  const r=spawnSync('docker',args,{env:{...env,POSTGRES_PASSWORD:password,POSTGRES_DB:'h5_bench'}})
  assert.equal(r.status,0,'Disposable database command failed')
  return r.stdout.toString().trim()
}
async function sql(query,args=[]){return (await db.query(query,args)).rows}
async function scalar(query,args=[]){return Object.values((await sql(query,args))[0])[0]}
function migrate(config){
  const r=spawnSync(resolve('node_modules/.bin/prisma'),['migrate','deploy','--config',config],{env,cwd})
  assert.equal(r.status,0,'Disposable migration failed')
}
async function server(module){
  const code=`const {app}=await import(${JSON.stringify(module)});const {monitorEventLoopDelay}=await import('node:perf_hooks');const stats=monitorEventLoopDelay({resolution:10});stats.enable();const server=app.listen(0,'127.0.0.1',()=>process.send(server.address().port));process.on('message',()=>{process.send({p95:stats.percentile(95)/1e6,max:stats.max/1e6});stats.reset()});`
  const child=spawn(process.execPath,['--input-type=module','-e',code],{env,cwd,stdio:['ignore','ignore','ignore','ipc']})
  children.push(child)
  const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>assert.fail('API startup failed'))])
  return {base:'http://127.0.0.1:'+port+'/api',child}
}
async function stop(s){if(s.child.exitCode===null&&s.child.signalCode===null){const done=once(s.child,'exit');s.child.kill();await done}}
async function loopStats(s){const done=once(s.child,'message');s.child.send('stats');return (await done)[0]}
const req=(base,path,body)=>fetch(base+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)})
const rounded=x=>+x.toFixed(2)
async function sampleConnections(){
  const [row]=await sql(`select count(*)::int as total,
    count(*) filter(where state='active')::int as active,
    count(*) filter(where wait_event_type='Lock')::int as locks,
    count(*) filter(where application_name='vivaderma-rate-limiter')::int as limiter
    from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()`)
  return row
}
async function run(servers, workload, count, concurrency, pace=0){
  let cursor=0, completed=0
  const latency=[],status={},errors={},connections={total:0,active:0,locks:0,limiter:0},samples={n:0}
  let done=false
  const telemetry=(async()=>{
    while(!done){
      const row=await sampleConnections()
      for(const k of Object.keys(connections))connections[k]=Math.max(connections[k],row[k])
      samples.n++
      await wait(20)
    }
  })()
  await Promise.all(servers.map(loopStats))
  const start=performance.now()
  try{
    await Promise.all(Array.from({length:concurrency},async()=>{
      for(;;){
        const i=cursor++;if(i>=count)return
        if(pace) await wait(Math.max(0,start+Math.floor(i/concurrency)*pace-performance.now()))
        const item=workload[i%workload.length], t=performance.now()
        try{
          const response=await fetch(servers[i%servers.length].base+item.path,{headers:item.cookie?{cookie:item.cookie}:{},signal:AbortSignal.timeout(10000)})
          if(response.status>=400){
            const content=await response.json().catch(()=>({}))
            const code=content.error?.code
            const label=typeof code==='string'&&/^[A-Z_]+$/.test(code)?code:'OTHER'
            errors[label]=(errors[label]||0)+1
          }else await response.arrayBuffer()
          status[response.status]=(status[response.status]||0)+1
        }catch(error){
          const type=error.name==='TimeoutError'?'timeout':'transport'
          errors[type]=(errors[type]||0)+1
          status[type]=(status[type]||0)+1
        }
        latency.push(performance.now()-t);completed++
      }
    }))
  }finally{done=true;await telemetry}
  const elapsed=performance.now()-start
  latency.sort((a,b)=>a-b)
  const metric=p=>rounded(latency[Math.min(latency.length-1,Math.ceil(count*p)-1)])
  const loop=await Promise.all(servers.map(loopStats))
  return {concurrency,count,completed,status,errors,p50:metric(.5),p95:metric(.95),p99:metric(.99),rps:rounded(1000*count/elapsed),
    loopP95:rounded(Math.max(...loop.map(x=>x.p95))),loopMax:rounded(Math.max(...loop.map(x=>x.max))),peakConnections:connections,dbSamples:samples.n}
}
async function originalFingerprint(){
  const tables=await sql("select tablename from pg_tables where schemaname='public' and tablename not in ('_prisma_migrations','rate_limit_buckets','account_email_intake') order by 1")
  const result={}
  for(const {tablename} of tables){
    const identifier='"'+tablename.replaceAll('"','""')+'"'
    const [row]=await sql(`select count(*)::int as count,md5(coalesce(string_agg(h,'' order by h),'')) as hash from (select md5(to_jsonb(t)::text) h from ${identifier} t) q`)
    result[tablename]=row
  }
  const sequences=await sql("select sequencename,last_value::text from pg_sequences where schemaname='public' order by 1")
  const photos={}
  for(const name of (await readdir(storage)).sort())photos[name]=createHash('sha256').update(await readFile(join(storage,name))).digest('hex')
  return {tables:result,sequences,photos}
}
function runModule(code){
  const result=spawnSync(process.execPath,['--input-type=module','-e',code],{env,cwd,encoding:'utf8',timeout:30000})
  assert.equal(result.status,0,'Isolated fixture module failed')
  return result.stdout.trim()
}
try{
  container=docker('run','--pull=never','-d','--name',name,'--log-driver','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB','-p','127.0.0.1::5432','postgres:17')
  for(let i=0;i<60;i++){try{docker('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres');break}catch{await wait(250)}}
  const host=docker('port',container,'5432/tcp');assert.match(host,/^127\.0\.0\.1:\d+$/);assert.notEqual(host,'127.0.0.1:5432')
  env.DATABASE_URL='postgresql://postgres:'+password+'@'+host+'/h5_bench'
  migrate(baselineConfig)
  db=new Client({connectionString:env.DATABASE_URL});await db.connect()
  const historical=await sql("select migration_name,checksum from _prisma_migrations order by migration_name")
  assert.equal(historical.length,21)
  assert.equal(await scalar("select to_regclass('rate_limit_buckets')"),null)
  let cookie,photoPath,before
  for(const [i,module] of modules.entries()){
    if(i===1){
      before=await originalFingerprint()
      for(const table of ['users','auth_sessions','patient_profiles','visit_records','shop_orders','shop_payments','patient_photo_submissions'])
        assert.ok(before.tables[table].count>0,table+' fixture missing')
      assert.equal(Object.keys(before.photos).length,1)
      migrate(resolve('backend/prisma.config.ts'))
      const applied=await sql("select migration_name,checksum from _prisma_migrations order by migration_name")
      assert.equal(applied.length,23);assert.deepEqual(applied.slice(0,21),historical)
      const after=await originalFingerprint();assert.deepEqual(after,before)
      const preservedLinkCount=Number(runModule(`const {prisma}=await import(${JSON.stringify(resolve('backend/dist/config/database.js'))});const {currentAccountDigest}=await import(${JSON.stringify(resolve('backend/dist/services/account-email.js'))});const actions=await prisma.accountAction.findMany({where:{kind:{in:['VERIFY','RESET','INVITE']}}});if(!actions.every(currentAccountDigest))throw Error('Historical link derivation changed');console.log(actions.length);await prisma.$disconnect()`))
      assert.ok(preservedLinkCount>=3)
      const queueIndexes=await sql("select indexname from pg_indexes where tablename='account_email_intake'")
      assert.equal(queueIndexes.length,4)
      const constraints=await sql("select pg_get_constraintdef(oid) as def from pg_constraint where conrelid='rate_limit_buckets'::regclass order by 1")
      assert.ok(constraints.some(x=>x.def.includes('PRIMARY KEY (policy, slot)')))
      assert.ok(constraints.some(x=>x.def.includes('65536')))
      const indexes=await sql("select indexname,indexdef from pg_indexes where tablename='rate_limit_buckets'")
      assert.ok(indexes.some(x=>x.indexdef.includes('(next_at)')))
      console.log(JSON.stringify({upgrade:'PASS',historicalMigrations:21,totalMigrations:23,unchangedTables:Object.keys(before.tables).length,unchangedSequences:before.sequences.length,unchangedSyntheticPhotos:Object.keys(before.photos).length,requiredConstraints:constraints.length,requiredIndexes:indexes.length,preservedHistoricalLinks:preservedLinkCount,intakeIndexes:queueIndexes.length}))
      const old=await server(modules[0])
      const legacy=await req(old.base,'/callbacks',{});assert.equal(legacy.status,400);await legacy.arrayBuffer()
      assert.equal(await scalar('select count(*)::int from rate_limit_buckets'),0)
      await stop(old)
      console.log(JSON.stringify({mixedVersionNegativeControl:'old API remains compatible with additive schema but bypasses H5 counters'}))
    }
    const servers=await Promise.all([server(module),server(module)])
    if(!cookie){
      const user=await req(servers[0].base,'/auth/register',{email:'bench@example.test',fullName:'Synthetic Benchmark',password:'fictional-benchmark-password'})
      assert.equal(user.status,201);cookie=user.headers.get('set-cookie').split(';')[0];await user.arrayBuffer()
      await sql("update users set email_verified_at=now() where email='bench@example.test'")
      await sql("insert into messaging_verifications(patient_profile_id,linked_user_id,verified_at) select p.id,u.id,now() from users u join patient_profiles p on p.user_id=u.id where u.email='bench@example.test'")
      await sql("insert into treatments(id,name,duration,is_active) values ('h5-bench','Synthetic Treatment',30,true) on conflict do nothing")
      const form=new FormData()
      const bytes=await sharp({create:{width:160,height:120,channels:3,background:'#aca'}}).jpeg().toBuffer()
      form.append('photo',new Blob([bytes],{type:'image/jpeg'}),'fictional.jpg');form.append('angle','FRONT')
      const upload=await fetch(servers[0].base+'/account/photo-submissions',{method:'POST',headers:{origin,cookie},body:form,signal:AbortSignal.timeout(10000)})
      assert.equal(upload.status,201);photoPath='/account/photo-submissions/'+(await upload.json()).id+'/content'
      const baseModules=dirname(modules[0])
      runModule(`const {prisma}=await import(${JSON.stringify(join(baseModules,'config/database.js'))});const {randomUUID}=await import('node:crypto');const {seal}=await import(${JSON.stringify(join(baseModules,'services/staff-crypto.js'))});const {enqueueAccountEmail}=await import(${JSON.stringify(join(baseModules,'services/account-email.js'))});const u=await prisma.user.findUniqueOrThrow({where:{email:'bench@example.test'},include:{patientProfile:true}});const admin=await prisma.user.create({data:{fullName:'Synthetic Clinician',email:'synthetic-staff@example.test',passwordHash:u.passwordHash,role:'ADMIN'}});await prisma.staffAccess.create({data:{userId:admin.id,role:'OWNER',secret:seal(admin.id,'JBSWY3DPEHPK3PXP'),recovery:['synthetic-fingerprint']}});await prisma.visitRecord.create({data:{patientProfileId:u.patientProfile.id,adminId:admin.id,visitDate:new Date('2026-12-01'),reason:'Synthetic fixture',skinAssessment:'synthetic',treatment:'synthetic',progress:'synthetic',recommendations:'synthetic'}});const order=await prisma.order.create({data:{number:'VD-SYNTHETIC-FIXTURE',userId:u.id,checkoutCartId:randomUUID(),idempotencyKey:randomUUID(),requestDigest:'f'.repeat(64),fullName:'Synthetic Buyer',email:u.email,phone:'2125550101',method:'PICKUP',instructions:'',subtotalCents:1000,shippingCents:0,taxCents:0,totalCents:1000,expiresAt:new Date(Date.now()+3600000)}});await prisma.payment.create({data:{orderId:order.id,stripeTaxId:'taxcalc_fictional_review',frontendOrigin:'https://clinic.example.test',live:false,amountCents:1000,expiresAt:new Date(Date.now()+3600000)}});await prisma.$transaction(async tx=>{await enqueueAccountEmail(tx,{kind:'RESET',userId:u.id,email:u.email});await enqueueAccountEmail(tx,{kind:'INVITE',patientId:u.patientProfile.id,email:u.email})});await prisma.$disconnect()`)
      const duplicate=await req(servers[1].base,'/auth/register',{email:'bench@example.test',fullName:'Synthetic Benchmark',password:'fictional-benchmark-password'})
      assert.equal(duplicate.status,409);assert.equal((await duplicate.json()).error.code,'EMAIL_IN_USE')
      console.log(JSON.stringify({originalRegistrationNegativeControl:{existingStatus:409,unusedStatus:201,existingCookie:duplicate.headers.has('set-cookie'),unusedCookie:true}}))
    }
    if(i===1){
      const known=await req(servers[0].base,'/auth/register',{email:'bench@example.test'})
      const unused=await req(servers[1].base,'/auth/register',{email:'unused-bench@example.test'})
      assert.equal(known.status,202);assert.equal(unused.status,202)
      assert.deepEqual(await known.json(),await unused.json())
      assert.ok(!known.headers.has('set-cookie')&&!unused.headers.has('set-cookie'))
      assert.equal(await scalar("select count(*)::int from users where email='unused-bench@example.test'"),0)
      console.log(JSON.stringify({newRegistrationControl:{existingStatus:202,unusedStatus:202,equalBody:true,cookies:false,unusedAccountsCreated:0}}))
    }
    for(const s of servers){await(await fetch(s.base+'/treatments')).arrayBuffer();await(await fetch(s.base+'/auth/me',{headers:{cookie}})).arrayBuffer()}
    const deadlocksBefore=await scalar("select deadlocks::text from pg_stat_database where datname=current_database()")
    const workloads=[{path:'/treatments',count:60},{path:'/auth/me',count:20,cookie},{path:'/appointments/availability?treatmentId=h5-bench',count:20},{path:photoPath,count:20,cookie}]
    for(const concurrency of [1,4,8]){
      for(const item of workloads){
        const result=await run(servers,[item],item.count,concurrency)
        console.log(JSON.stringify({revision:i?'H5':'baseline',path:item.path===photoPath?'private-photo':item.path,...result}))
      }
    }
    // Sustained bounded mixed requests over approximately eight seconds,
    // with 4 clients split between two independent backend processes.
    const sustained=await run(servers,workloads,160,4,200)
    console.log(JSON.stringify({revision:i?'H5':'baseline',path:'sustained-mixed',...sustained}))
    const statuses=await Promise.all(Array.from({length:12},(_,j)=>req(servers[j%2].base,'/callbacks',{})))
    const codes=statuses.map(r=>r.status);await Promise.all(statuses.map(r=>r.arrayBuffer()))
    console.log(JSON.stringify({revision:i?'H5':'baseline',callbackNegativeControl:{admitted:codes.filter(x=>x===400).length,throttled:codes.filter(x=>x===429).length,other:codes.filter(x=>![400,429].includes(x))},deadlocksDelta:Number(await scalar("select deadlocks::text from pg_stat_database where datname=current_database()"))-Number(deadlocksBefore)}))
    assert.equal(codes.filter(x=>x===429).length,i?4:0)
    await Promise.all(servers.map(stop))
  }
  const protection=await originalFingerprint()
  const rows=await scalar('select count(*)::int from rate_limit_buckets')
  const bytes=await scalar("select pg_total_relation_size('rate_limit_buckets')::int")
  await sql('update rate_limit_buckets set next_at=0')
  runModule(`const {cleanupRateLimits,closeRateLimits}=await import(${JSON.stringify(resolve('backend/dist/middleware/rate-limit.js'))});await cleanupRateLimits();await closeRateLimits()`)
  assert.equal(await scalar('select count(*)::int from rate_limit_buckets'),0)
  assert.deepEqual(await originalFingerprint(),protection)
  console.log(JSON.stringify({cleanup:'PASS',beforeRows:rows,afterRows:0,tableAndIndexBytes:bytes,clinicalAuthFinancialRecordsUnchanged:true}))
}finally{
  for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill()
  if(db)await db.end().catch(()=>{})
  if(container)docker('rm','-f',container)
  await rm(cwd,{recursive:true,force:true})
}
