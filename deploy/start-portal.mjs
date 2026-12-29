import {readFile,lstat,realpath,access} from 'node:fs/promises'
import {Client} from 'pg'

async function preflight() {
  const env=process.env
  const booking=env.PATIENT_BOOKING_ONLY==='true'
  const care=env.CLIENT_SKINCARE_ENABLED==='true'
  const store=env.STORE_ADMIN_ENABLED==='true'
  if (store) {
    const dir='/var/data/vivaderma/products'
    if (!booking || env.PRODUCT_IMAGE_DIR!==dir || await realpath(dir)!==dir) throw Error()
    const stat=await lstat(dir)
    if (!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode & 0o077) ||
        stat.dev===(await lstat('/')).dev) throw Error()
    await access(dir,7)
  }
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
    let baseline=await readFile(new URL(care?'./care-audit.sql':booking?'./booking-audit.sql':'./staff-audit.sql',import.meta.url),'utf8')
    if (env.HOSTED_CLAUDE_ENABLED==='true' || env.HOSTED_TRANSCRIPTION_ENABLED==='true') {
      if (!booking) throw Error()
      baseline=baseline.replace('/*assistant-tables*/', ", 'assistant_limits','assistant_days'")
      const check=await client.query(`
        SELECT bool_and(has_table_privilege(t,'SELECT') AND has_table_privilege(t,'INSERT')
          AND has_table_privilege(t,'UPDATE') AND NOT has_table_privilege(t,'DELETE,TRUNCATE,TRIGGER,REFERENCES')) AS allowed
        FROM unnest(ARRAY['assistant_limits','assistant_days']) AS a(t)`)
      if(check.rows[0]?.allowed!==true) throw Error()
    }
    const tables=['product_categories','products','product_images','inventory_movements','shipping_settings',
      'order_items','inventory_reservations','cart_items']
    const {rows}=store
      ? await client.query(baseline.replace('/*store-admin-tables*/', tables.map(name=>", '"+name+"'").join('')))
      : await client.query(baseline)
    if (store) {
      const check=await client.query(await readFile(new URL('./store-admin-audit.sql',import.meta.url),'utf8'))
      if(check.rows.length!==1 || check.rows[0].allowed!==true) throw Error()
    }
    if (rows.length!==1||Object.keys(rows[0]).length!==9||!Object.values(rows[0]).every(v=>v===true))throw Error()
  } finally {await client.end()}
}
try {await preflight();await import('./backend/dist/start-staff.js')}
catch {console.error('Staff portal startup denied. Check deployment controls privately.');process.exit(1)}
