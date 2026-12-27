// Synthetic test deployment only. No production entry point imports this module.
export function probeURL(raw) {
  const u=new URL(raw)
  if (!['postgres:','postgresql:'].includes(u.protocol) || !/^dpg-[a-z0-9]+-[a-z]$/.test(u.hostname) ||
    u.pathname!=='/vd_staff_probe'|| u.username!=='vd_probe_operator'|| !u.password ||
    (u.port && u.port!=='5432') || u.search || u.hash) throw Error()
  u.search='?sslmode=require&uselibpqcompat=true'
  return u
}
export async function verifyTLS(db){
  const {rows:[r]}=await db.query('SELECT ssl,version,bits FROM pg_stat_ssl WHERE pid=pg_backend_pid()')
  if(!r?.ssl||!['TLSv1.2','TLSv1.3'].includes(r.version)||r.bits<128)throw Error()
  return r.version
}
