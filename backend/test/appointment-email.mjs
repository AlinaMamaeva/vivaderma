// Only through the disposable portal-rehearsal.sh appointment-email fixture.
import assert from 'node:assert/strict'
assert.equal(process.argv[2], 'appointment-email')
assert.ok(process.argv[1].endsWith('/portal-rehearsal.mjs'))
const inbox = []
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://api.resend.com/emails')
  inbox.push(JSON.parse(options.body))
  return new Response(null, { status: 202 })
}
const { prisma } = await import('../dist/config/database.js')
const { requestAppointment, getAvailability } = await import('../dist/services/appointments.js')
const { processAccountEmails: drain } = await import('../dist/services/account-email.js')
// Advance only unclaimed test jobs to avoid host/Docker clock skew.
async function tick() {
  await drain(0)
  await prisma.accountEmailJob.updateMany({where:{status:'PENDING',attempts:0},data:{dueAt:new Date(0)}})
}
try {
  assert.equal(await prisma.user.count(), 0)
  const email = 'client@example.test'
  const user = { id: crypto.randomUUID(), fullName: 'Synthetic' }
  await prisma.$executeRaw`INSERT INTO users(id,full_name,email,password_hash,email_verified_at,created_at,updated_at)
    VALUES (${user.id}::uuid,'Synthetic',${email},'disabled',now(),now(),now())`
  await prisma.$executeRaw`INSERT INTO patient_profiles(id,user_id,created_at,updated_at)
    VALUES (gen_random_uuid(),${user.id}::uuid,now(),now())`
  const day = (await getAvailability('customized')).days[2]
  const input = { email, clientName: user.fullName, phone: '2125550101', date: day.date,
    startsAt: day.slots[0].startsAt, treatmentId: 'customized' }
  const { id } = await requestAppointment(input, user.id)
  await assert.rejects(requestAppointment(input, user.id), { code: 'SLOT_UNAVAILABLE' })
  const set = (status, minutes) => prisma.appointment.update({ where: { id }, data: {
    status, startsAt: new Date(Date.now()+minutes*60000), endsAt: new Date(Date.now()+(minutes+60)*60000),
  } })
  await set('PENDING', 1439)
  await tick()
  await drain()
  assert.equal(inbox.length, 2, JSON.stringify(await prisma.accountEmailJob.findMany({select:{status:true,attempts:true}})))
  assert.equal(inbox.filter(m => m.to[0]==='vivadermanyc@gmail.com' && /New appointment request/.test(m.subject)).length, 1)
  assert.ok(inbox.some(m => m.to[0]===email))
  await set('CONFIRMED', 1441)
  await tick()
  await drain()
  assert.equal(inbox.length, 2, JSON.stringify(await prisma.accountEmailJob.findMany({select:{status:true,attempts:true}})))
  await set('CONFIRMED', 1440)
  await Promise.all([tick(), tick()])
  await Promise.all([drain(), drain()])
  await drain()
  assert.equal(inbox.length, 3)
  assert.equal(inbox[2].to[0], email)
  assert.match(inbox[2].text, /24 hours/)
  assert.ok(inbox.every(m => !/customized|212555|synthetic|example.test|token/i.test(m.subject+m.text)))
  // A queued reminder must be rechecked even after a retryable provider failure.
  await set('CONFIRMED', 1436)
  let failed
  await tick()
  await drain(1, async key => { failed = key; return new Response(null,{status:503}) })
  assert.ok(failed, JSON.stringify(await prisma.accountEmailJob.findMany({select:{status:true,attempts:true}})))
  await prisma.accountEmailJob.update({where:{actionId:failed},data:{dueAt:new Date(0)}})
  await set('CONFIRMED', 1433)
  await tick()
  await drain()
  assert.equal(inbox.length, 4)
  assert.equal((await prisma.accountEmailJob.findUniqueOrThrow({where:{actionId:failed}})).status,'CANCELLED')
  await set('CONFIRMED', 1430)
  await tick()
  await set('CANCELLED', 1430)
  await drain()
  assert.equal(inbox.length, 4)
  assert.equal(await prisma.accountEmailJob.count({where:{status:'CANCELLED'}}),2)
  await prisma.$executeRaw`UPDATE writing_usage SET requests=79 WHERE scope='resend'`
  const {chargeAttempt} = await import('../dist/services/provider-budget.js')
  await chargeAttempt('resend',80)
  await assert.rejects(chargeAttempt('resend',80),{code:'PROVIDER_LIMIT'})
  console.log('PASS: request, conflict, privacy, timing, concurrency, retry, reschedule, cancellation, daily cap')
} finally { await prisma.$disconnect() }
