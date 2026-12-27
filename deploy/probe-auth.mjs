import assert from 'node:assert/strict'
import {readFileSync,writeSync} from 'node:fs'
import {TOTP} from 'otpauth'
import {checkStaffSurface} from './staff-acceptance.mjs'
let stage='init'
try{
  const {id,email,password,enrollment}=JSON.parse(readFileSync(0,'utf8'))
  const {app}=await import('../backend/dist/app.js')
  const {prisma}=await import('../backend/dist/config/database.js')
  const {closeRateLimits}=await import('../backend/dist/middleware/rate-limit.js')
  const server=app.listen(0,'127.0.0.1')
  await new Promise(resolve=>server.once('listening',resolve))
  try{
    const origin='http://127.0.0.1:'+server.address().port
    stage='runtime_grants'
    const [checks]=await prisma.$queryRawUnsafe(readFileSync('deploy/staff-audit.sql','utf8'))
    assert.ok(Object.keys(checks).length===9&&Object.values(checks).every(v=>v===true))
    await assert.rejects(prisma.$queryRawUnsafe('SELECT 1 FROM patient_photos LIMIT 0'),err=>err.code==='P2010'||err.code==='P1010')
    stage='surface'
    await checkStaffSurface(origin)
    const call=(path,body,cookie='',source=process.env.CORS_ORIGINS)=>fetch(origin+'/api/'+path,{
      method:body?'POST':'GET',headers:{origin:source,cookie,'X-Private-Identity':id,'content-type':'application/json'},body:body&&JSON.stringify(body)})
    const cookie=r=>r.headers.getSetCookie()[0].split(';')[0]
    stage='origin'
    const bad=await call('auth/login',{email,password},'','https://outside.example.test')
    assert.equal(bad.status,403)
    assert.ok(!bad.headers.has('access-control-allow-origin'))
    stage='enrollment'
    const start=await call('auth/login',{email,password,enrollment})
    assert.equal(start.status,202)
    assert.equal((await call('auth/me',null,cookie(start))).status,401)
    const {manual}=await start.json()
    const otp=new TOTP({secret:manual})
    const code=otp.generate()
    const verify=(code,t)=>call('auth/staff/verify',{code},t)
    const verified=await verify(code,cookie(start))
    assert.equal(verified.status,200)
    const result=await verified.json()
    assert.equal(result.user.staffRole,'OWNER')
    assert.equal(result.recoveryCodes.length,8)
    assert.ok(['HttpOnly','Secure','SameSite=Lax','Path=/','__Host-'].every(x=>verified.headers.getSetCookie()[0].includes(x)))
    const session=cookie(verified)
    stage='isolation'
    for(const path of ['auth/me','auth/security/settings'])assert.equal((await call(path,null,session)).status,200)
    for(const path of ['admin/dashboard','admin/patients','account','orders'])assert.equal((await call(path,null,session)).status,404)
    for(const path of ['auth/register','auth/security/forgot-password','auth/staff/manage/'+id,'appointments','checkout','account/photos','stripe','callbacks'])assert.equal((await call(path,{},session)).status,404)
    stage='replay'
    const challenge=async()=>{const r=await call('auth/login',{email,password});assert.equal(r.status,202);return cookie(r)}
    assert.equal((await verify(code,await challenge())).status,403)
    stage='recovery'
    const recovered=await verify(result.recoveryCodes[0],await challenge())
    assert.equal(recovered.status,200)
    assert.equal((await call('auth/me',null,session)).status,401)
    assert.equal((await verify(result.recoveryCodes[0],await challenge())).status,403)
    assert.equal((await call('auth/logout',{},cookie(recovered))).status,204)
    assert.equal((await call('auth/me',null,cookie(recovered))).status,401)
    stage='pool_tls'
    const [pools]=await prisma.$queryRawUnsafe("SELECT count(*)::int n,min(version) version,bool_and(ssl AND version IN ('TLSv1.2','TLSv1.3') AND bits>=128) secure FROM pg_stat_ssl JOIN pg_stat_activity USING(pid) WHERE usename=current_user")
    assert.ok(pools.n>=2 && pools.secure)
    writeSync(3,'PASS '+pools.version+' '+pools.n)
  } finally {server.close();await prisma.$disconnect();await closeRateLimits()}
}catch{writeSync(3,'FAIL '+stage);process.exit(1)}
