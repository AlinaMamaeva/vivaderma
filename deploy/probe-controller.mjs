import {createServer} from 'node:http'
import {spawnSync} from 'node:child_process'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {Client} from 'pg'
import {probeURL,verifyTLS} from './probe-tls.mjs'

const hex=()=>randomBytes(32).toString('hex')
let stage='scope'
async function check(){
  const e=process.env
  if(e.RENDER!=='true'||e.VD_RESTRICTED_TEST!=='synthetic-only'||e.NODE_TLS_REJECT_UNAUTHORIZED!==undefined||
     e.DATABASE_URL||e.DEBUG||e.NODE_DEBUG||e.NODE_DEBUG_NATIVE)throw Error()
  const url=probeURL(e.PROBE_DB)
  delete e.PROBE_DB
  const db=new Client({connectionString:url.href,connectionTimeoutMillis:6000})
  stage='operator_tls'
  await db.connect()
  try{
    console.log('Operator transport',await verifyTLS(db))
    stage='empty_target'
    const {rows:[r]}=await db.query("SELECT current_database() AS name, current_user AS actor, current_setting('server_version_num')::int AS ver, (SELECT count(*) FROM pg_tables WHERE schemaname='public')::int AS n")
    if(r.name!=='vd_staff_probe'||r.actor!=='vd_probe_operator'||Math.floor(r.ver/10000)!==17)throw Error()
    const clean={PATH:e.PATH,HOME:e.HOME,NODE_ENV:'production'}
    if(r.n===0){
      stage='schema'
      const prismaURL=new URL(url)
      prismaURL.search='?sslmode=require&sslaccept=accept_invalid_certs'
      const migrated=spawnSync('node_modules/.bin/prisma',['migrate','deploy','--config','backend/prisma.config.ts'],
        {env:{...clean,DATABASE_URL:prismaURL.href},timeout:90000,stdio:'ignore'})
      if(migrated.status!==0)throw Error()
    }
    stage='migration_checksums'
    const {rows}=await db.query('SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations')
    if(rows.length!==23||new Set(rows.map(x=>x.migration_name)).size!==23)throw Error()
    for(const m of rows){
      if(!/^[a-z0-9_]+$/.test(m.migration_name)||!m.finished_at||m.rolled_back_at||
        createHash('sha256').update(readFileSync('backend/prisma/migrations/'+m.migration_name+'/migration.sql')).digest('hex')!==m.checksum)throw Error()
    }
    stage='synthetic_only'
    if((await db.query('SELECT 1 FROM users LIMIT 1')).rowCount)throw Error()
    stage='role'
    const user='vd_test_'+randomBytes(8).toString('hex')
    const credential=hex()
    await db.query('BEGIN')
    await db.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    // Keep the random test password out of SQL statement text.
    await db.query("SELECT set_config('vd.temporary_password',$1,true)",[credential])
    await db.query(`DO $role$
      BEGIN
        EXECUTE format('CREATE ROLE %I LOGIN CONNECTION LIMIT 8 VALID UNTIL %L PASSWORD %L',
          '${user}',now()+interval '10 minutes',current_setting('vd.temporary_password'));
      END $role$`)
    for(const permissions of [
      'USAGE ON SCHEMA public','SELECT, UPDATE(password_hash,session_version,updated_at) ON users',
      'SELECT, UPDATE("lastStep",recovery,secret,"grantHash","grantUntil","pendingSecret","challengeHash","challengeUntil","challengeVersion",failures,"lockedUntil") ON "StaffAccess"',
      'SELECT,INSERT,UPDATE,DELETE ON auth_sessions,rate_limit_buckets','SELECT,INSERT ON "AccessEvent"','SELECT,UPDATE(state) ON account_actions'
    ])await db.query('GRANT '+permissions+' TO '+user)
    await db.query('COMMIT')
    const operatorURL=url.href
    url.username=user
    url.password=credential
    const env={...clean,STAFF_PORTAL_ONLY:'true',PUBLIC_RELEASE_ONLY:'false',PRIVATE_PHOTO_WRITES:'paused',
      AUTH_COOKIE_SECURE:'true',CORS_ORIGINS:'https://clinic.example.test',RATE_LIMIT_SECRET:hex(),ADMIN_MFA_KEY:hex(),AUTH_JWT_SECRET:hex()}
    try{
      stage='fixture'
      const id=randomUUID()
      const email=hex().slice(0,16)+'@example.test'
      const password=hex()
      const setup=spawnSync(process.execPath,['--input-type=module','-e',`
        import {readFileSync,writeSync} from 'node:fs'
        import {hashPassword} from './backend/dist/services/auth.js'
        import {grantEnrollment} from './backend/dist/services/staff.js'
        import {prisma} from './backend/dist/config/database.js'
        const {id,email,password}=JSON.parse(readFileSync(0,'utf8'))
        await prisma.user.create({data:{id,email,fullName:'Synthetic Test',role:'ADMIN',passwordHash:await hashPassword(password)}})
        writeSync(3,await grantEnrollment(id))
        await prisma.$disconnect()`],{env:{...env,DATABASE_URL:operatorURL},input:JSON.stringify({id,email,password}),stdio:['pipe','ignore','ignore','pipe'],timeout:20000})
      if(setup.status!==0)throw Error()
      const enrollment=setup.output[3].toString()
      stage='synthetic_auth'
      const probe=spawnSync(process.execPath,['deploy/probe-auth.mjs'],{env:{...env,DATABASE_URL:url.href},input:JSON.stringify({id,email,password,enrollment}),stdio:['pipe','ignore','ignore','pipe'],timeout:60000})
      const result=probe.output?.[3]?.toString()||''
      if(probe.status!==0||!/^PASS TLSv1\.[23] [0-9]+$/.test(result)){
        if(/^FAIL [a-z_]+$/.test(result))stage=result.slice(5)
        throw Error()
      }
      console.log('Staff checks',result)
      stage='audit'
      if((await db.query(`SELECT count(distinct action)::int n FROM "AccessEvent" WHERE actor=$1 AND outcome='SUCCESS' AND action IN ('ENROLLED','RECOVERY_LOGIN')`,[id])).rows[0].n!==2)throw Error()
      stage='deactivate'
      await db.query('UPDATE "StaffAccess" SET active=false,secret=null,recovery=ARRAY[]::text[] WHERE "userId"=$1',[id])
    } finally {

      await db.query('ALTER ROLE '+user+' NOLOGIN')
    }
  }finally{await db.end()}
}
try{
  await check()
  console.log('Synthetic checks complete')
  createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.statusCode=req.url==='/healthz'&&req.method==='GET'?200:404;res.end()}).listen(Number(process.env.PORT),'0.0.0.0')
}catch{console.error('Synthetic test halted at '+stage);process.exit(1)}
