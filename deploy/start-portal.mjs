import {readFile,lstat,realpath,access} from 'node:fs/promises'
import {Client} from 'pg'

async function preflight() {
  const env=process.env
  const booking=env.PATIENT_BOOKING_ONLY==='true'
  const care=env.CLIENT_SKINCARE_ENABLED==='true'
  if (care) {
    const dir='/var/data/vivaderma/photos'
    if (!booking || env.PATIENT_PHOTO_DIR!==dir || await realpath(dir)!==dir ||
        !['paused','integrity-v1'].includes(env.PRIVATE_PHOTO_WRITES)) throw Error()
    const stat=await lstat(dir)
    if (!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode & 0o077) ||
        stat.dev===(await lstat('/')).dev) throw Error()
    await access(dir,env.PRIVATE_PHOTO_WRITES==='paused'?5:7)
  }
  if (env.NODE_ENV!=='production'||env.STAFF_PORTAL_ONLY!==(booking?'false':'true')||env.PUBLIC_RELEASE_ONLY!=='false'||
      (!care && env.PRIVATE_PHOTO_WRITES!=='paused')||env.AUTH_COOKIE_SECURE!=='true'||env.NODE_TLS_REJECT_UNAUTHORIZED!==undefined||
      env.DEBUG||env.NODE_DEBUG||env.NODE_DEBUG_NATIVE||env.PGSSLMODE==='disable') throw Error()
  if (!/^[1-9][0-9]{0,4}$/.test(env.PORT)||Number(env.PORT)>65535) throw Error()
  env.BACKEND_PORT=env.PORT
  const origin=new URL(env.CORS_ORIGINS)
  if(origin.protocol!=='https:'||origin.origin!==env.CORS_ORIGINS||
    !(origin.hostname==='portal.vivadermaclinic.com'||(env.RENDER_EXTERNAL_HOSTNAME===origin.hostname&&origin.hostname.endsWith('.onrender.com'))))throw Error()
  const db=new URL(env.DATABASE_URL)
  if (!['postgresql:','postgres:'].includes(db.protocol)||!db.username||!db.password||
     db.search!=='?sslmode=verify-full'||!db.hostname||db.hash) throw Error()
  const client=new Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:6000,statement_timeout:5000})
  try {
    await client.connect()
    const {rows}=await client.query(await readFile(new URL(care?'./care-audit.sql':booking?'./booking-audit.sql':'./staff-audit.sql',import.meta.url),'utf8'))
    if (rows.length!==1||Object.keys(rows[0]).length!==9||!Object.values(rows[0]).every(v=>v===true))throw Error()
  } finally {await client.end()}
}
try {await preflight();await import('./backend/dist/start-staff.js')}
catch {console.error('Staff portal startup denied. Check deployment controls privately.');process.exit(1)}
