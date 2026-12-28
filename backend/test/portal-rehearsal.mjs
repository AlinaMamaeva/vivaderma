import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, existsSync } from 'node:fs'
import { Client } from 'pg'

const db = new URL(process.env.DATABASE_URL)
assert.ok(db.hostname === '127.0.0.1' && db.port && db.port !== '5432' && db.pathname === '/vd_staff'
  && db.username === 'vd_runtime' && db.search === '?sslmode=verify-full' && !existsSync('backend/.env'))
const emergency = process.argv[2] === 'emergency'
const origin = 'https://portal.vivadermaclinic.com'
const secret = () => randomBytes(32).toString('hex')
Object.assign(process.env, {
  NODE_ENV:'production', SMS_WORKER_ENABLED:'false', STAFF_PORTAL_ONLY:String(emergency), PATIENT_BOOKING_ONLY:String(!emergency),
  PUBLIC_RELEASE_ONLY:'false', PRIVATE_PHOTO_WRITES:'paused', CORS_ORIGINS:origin,
  AUTH_JWT_SECRET:secret(), RATE_LIMIT_SECRET:secret(), ADMIN_MFA_KEY:secret(), DATABASE_POOL_MAX:'4',
  AUTH_COOKIE_SECURE:'true', CLINIC_TIME_ZONE:'America/New_York',
  ...(!emergency && { ACCOUNT_EMAIL_PROVIDER:'resend', ACCOUNT_EMAIL_APPROVED:'true', ACCOUNT_EMAIL_SECRET:secret(),
    ACCOUNT_EMAIL_ORIGIN:origin, ACCOUNT_EMAIL_FROM:'noreply@mail.vivadermaclinic.com',
    ACCOUNT_RESEND_API_KEY:secret(), RESEND_DAILY_LIMIT:'80', APPOINTMENT_EMAIL_APPROVED:'true' })
})
if (process.argv[2] === 'appointment-email') {
  await import('./appointment-email.mjs')
  process.exit(0)
}
const care = process.argv[2] === 'care'
const rollback = process.argv[2] === 'care-off'
if (care) Object.assign(process.env, {CLIENT_SKINCARE_ENABLED:'true',PATIENT_PHOTO_DIR:'/var/data/vivaderma/photos'})
if (!emergency && !care && !rollback) {
  for (const override of [{STAFF_PORTAL_ONLY:'true'}, {SMS_WORKER_ENABLED:'true'}, {RELEASE_3_LOCAL:'true'},
    {STRIPE_PAYMENTS_ENABLED:'true'}, {PRIVATE_PHOTO_WRITES:'integrity-v1'}, {ACCOUNT_EMAIL_ORIGIN:'https://other.example.test'},
    {ACCOUNT_EMAIL_SECRET:process.env.AUTH_JWT_SECRET}, {ACCOUNT_EMAIL_APPROVED:'false'}, {VOICE_PROVIDER:'mock'}]) {
    const probe = spawnSync(process.execPath,['backend/dist/config/environment.js'],{env:{...process.env,...override},stdio:'ignore'})
    assert.equal(probe.status,1,Object.keys(override)[0])
  }
}
const sql = new Client({connectionString:db.href})
await sql.connect()
const audit = await sql.query(readFileSync(care?'deploy/care-audit.sql':emergency?'deploy/staff-audit.sql':'deploy/booking-audit.sql','utf8'))
for (const [key,value] of Object.entries(audit.rows[0])) assert.equal(value,true,key)
await assert.rejects(sql.query("INSERT INTO users(role) VALUES ('ADMIN')"),{code:'42501'})
if (!care) await assert.rejects(sql.query("SELECT 1 FROM patient_photos"),{code:'42501'})
if (care) await assert.rejects(sql.query('SELECT 1 FROM sms_jobs'),{code:'42501'})
await sql.end()
if (rollback) { console.log('Phase 1 privilege rollback passed'); process.exit(0) }
const inbox = []
const local = globalThis.fetch
globalThis.fetch = async (url,options) => {
  assert.equal(url,'https://api.resend.com/emails')
  inbox.push(JSON.parse(options.body))
  return new Response(null,{status:202})
}
const {app} = await import('../dist/app.js')
const {prisma} = await import('../dist/config/database.js')
const {closeRateLimits} = await import('../dist/middleware/rate-limit.js')
const {processAccountIntake,requestPublicAccountEmail} = await import('../dist/services/account-intake.js')
const {processAccountEmails,deriveAccountToken,enqueueAccountEmail} = await import('../dist/services/account-email.js')
const {resetAccountPassword,verifyAccountEmail} = await import('../dist/services/account-security.js')
const server = app.listen(0,'127.0.0.1')
await once(server,'listening')
const base = 'http://127.0.0.1:'+server.address().port
let cookie = ''
async function call(path,expected,data,method=data?'POST':'GET'){
  const response = await local(base+path,{method,headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(data)})
  assert.equal(response.status,expected,path+' status '+response.status)
  return response
}
try {
  if (care) {
    await (await import('./phase2.mjs')).verifyCare({ call, prisma, inbox, processAccountEmails,
      useCookie: value => {cookie=value}, secret })
  } else {
  await call('/api/ready',200)
  await call('/login',200)
  await call('/register',emergency?404:200)
  await call('/api/account/photos',404)
  const email = 'synthetic@example.test'
  if (emergency) {
    await call('/api/auth/register',404,{email})
    await assert.rejects(prisma.appointment.count())
    assert.equal(await prisma.user.count({where:{role:'PATIENT'}}),1)
  } else {
    const owner = await prisma.user.findFirstOrThrow({where:{role:'ADMIN'}})
    await requestPublicAccountEmail('RESET',owner.email,'en')
    assert.equal((await processAccountIntake()).failures,0)
    assert.equal(await prisma.accountEmailIntake.count({where:{processedAt:{not:null}}}),1)
    assert.equal(await prisma.accountAction.count(),0)
    for (const kind of ['VERIFY','RESET']) {
      const a = await enqueueAccountEmail(prisma,{kind,userId:owner.id,email:owner.email})
      const token = deriveAccountToken(a.id,kind)
      await assert.rejects(kind==='VERIFY'?verifyAccountEmail(owner.id,token):resetAccountPassword(token,secret()),
        e=>e.code==='ACCOUNT_LINK_INVALID')
    }
    await call('/api/auth/register',400,{email,role:'ADMIN'})
    await call('/api/auth/register',202,{email})
    await processAccountIntake()
    for (let i=0;i<5 && !inbox.length;i++) {
      await new Promise(resolve=>setTimeout(resolve,100))
      await Promise.all([processAccountEmails(),processAccountEmails()])
    }
    assert.equal(inbox.length,1)
    assert.ok(inbox[0].text.includes(origin+'/complete-registration#token='))
    const token = inbox[0].text.split('#token=')[1].split(/\s/)[0]
    const body = {token,fullName:'Synthetic Patient',password:secret()}
    const result = await call('/api/auth/register/complete',201,body)
    cookie = result.headers.get('set-cookie').split(';')[0]
    assert.equal((await result.json()).user.role,'PATIENT')
    await call('/api/auth/register/complete',400,body)
    await call('/api/account/profile',200)
    await call('/api/admin/appointments',403)
    await call('/api/account/messages',404)
    await call('/api/auth/security/invitations',404)
    const availability = await (await call('/api/appointments/availability?treatmentId=customized',200)).json()
    const day = availability.days.find(d=>d.slots.some(s=>s.available))
    await call('/api/appointments',201,{email,phone:'2125550101',clientName:body.fullName,treatmentId:'customized',
      date:day.date,startsAt:day.slots.find(s=>s.available).startsAt})
    const {updateAppointmentStatus} = await import('../dist/services/admin.js')
    const {id} = await prisma.appointment.findFirstOrThrow()
    await updateAppointmentStatus(id,'CONFIRMED',owner.id)
    const {rescheduleAppointment} = await import('../dist/services/appointments.js')
    const otherDay = availability.days.find(d=>d.date!==day.date && d.slots.some(s=>s.available))
    await rescheduleAppointment(id,otherDay.date,otherDay.slots.find(s=>s.available).startsAt,owner.id)
    await updateAppointmentStatus(id,'CANCELLED',owner.id)
    await new Promise(resolve=>setTimeout(resolve,100))
    await processAccountEmails()
    const adminIndex = inbox.findIndex(m=>m.to[0]==='vivadermanyc@gmail.com')
    assert.ok(adminIndex>=0)
    assert.match(inbox.splice(adminIndex,1)[0].subject,/New appointment request/)
    assert.equal(inbox.length,5)
    assert.ok(inbox.slice(1).every(m=>m.to[0]===email && !/customized|synthetic|token|212555/i.test(m.text)))
    await call('/api/account/appointments',200)
    const {readClinicSchedule,changeClinicSchedule} = await import('../dist/services/clinic-schedule.js')
    const {timeZone,...schedule} = await readClinicSchedule()
    assert.equal(timeZone,'America/New_York')
    await changeClinicSchedule({...schedule,minAdvanceMinutes:90},owner.id,true)
    assert.equal((await readClinicSchedule()).minAdvanceMinutes,90)
    await call('/api/auth/security/forgot-password',204,{email})
    for (let i=0;i<5 && inbox.length<6;i++) {
      await new Promise(resolve=>setTimeout(resolve,100))
      assert.equal((await processAccountIntake()).failures,0)
      assert.equal((await processAccountEmails()).failures,0)
    }
    assert.equal(await prisma.accountAction.count({where:{kind:'RESET',email}}),1)
    assert.equal(inbox.length,6)
    assert.ok(inbox[5].text.includes(origin+'/reset-password#token='))
    const change = {password:secret(),token:inbox[5].text.split('#token=')[1].split(/\s/)[0]}
    await call('/api/auth/security/reset-password',204,change)
    await call('/api/auth/security/reset-password',400,change)
    await call('/api/account/profile',401)
    const {queueSnapshot,closeMonitoringPool} = await import('../dist/operations/queues.js')
    try { assert.deepEqual(Object.keys((await queueSnapshot()).queues).sort(),['accountEmail','rateCleanup','recovery','registration']) }
    finally { await closeMonitoringPool() }
    console.log('Synthetic portal RSS MiB',Math.ceil(process.memoryUsage().rss/1048576))
  }
  }
} finally {
  server.close()
  await closeRateLimits()
  await prisma.$disconnect()
}
