import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'

// Do not accept arbitrary target URLs or credentials. Never follow a redirect.
export async function checkStaffSurface(origin) {
  const get=async(path,status=200)=>{
    const r=await fetch(origin+path,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(8000)})
    assert.equal(r.status,status,path)
    assert.match(r.headers.get('cache-control')||'',/\bno-store\b/)
    assert.equal(r.headers.get('set-cookie'),null)
    return r
  }
  const login=await get('/login')
  assert.match(login.headers.get('content-security-policy')||'',/frame-ancestors 'none'/)
  assert.match(login.headers.get('x-robots-tag')||'',/noindex/)
  assert.match(await login.text(),/\/assets\//)
  assert.equal((await (await get('/api/ready')).json()).status,'ready')
  assert.deepEqual(await (await get('/api/site-mode')).json(),{staffOnly:true,publicOnly:false})
  await get('/api/auth/me',401)
  for(const path of ['/api/admin/dashboard','/api/admin/patients','/api/account','/api/shop','/api/orders'])await get(path,404)
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  assert.equal(process.argv[2],'--approved-portal','Hosted run requires explicit authorization')
  assert.ok(!process.env.NODE_TLS_REJECT_UNAUTHORIZED,'Use default certificate validation')
  await checkStaffSurface('https://portal.vivadermaclinic.com')
  console.log('Unauthenticated staff surface passed. Interactive acceptance still required.')
}
