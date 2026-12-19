import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

test('scheduled routine progress, date boundaries, concurrency, and previous-plan history', async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Set AUTH_TEST_DATABASE_URL to a disposable, migrated database.')
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL,
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_COOKIE_SECURE: 'true',
    CORS_ORIGINS: origin,
    CLINIC_TIME_ZONE: 'America/New_York',
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { clinicDateKey } = await import('../dist/services/booking-schedule.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`
  const tag = randomUUID()
  const emails = ['admin', 'patient', 'other'].map((role) => role + '-' + tag + '@example.test')
  const password = randomBytes(20).toString('hex')
  const profiles = []
  let adminId

  function request(path, { method = 'GET', data, cookie, requestOrigin = origin } = {}) {
    return fixtureFetch(base + path, {
      method, headers: {
        Origin: requestOrigin,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    })
  }

  async function read(path, cookie) {
    const response = await request(path, { cookie })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }

  async function authenticate(path, data, status) {
    const response = await request('/auth/' + path, { method: 'POST', data })
    assert.equal(response.status, status)
    return response.headers.get('set-cookie').split(';')[0]
  }

  try {
    ;({ id: adminId } = await prisma.user.create({
      data: { fullName: 'Fictional Clinician', email: emails[0], role: 'ADMIN', passwordHash: await hashPassword(password) },
      select: { id: true },
    }))
    const admin = await authenticate('login', { email: emails[0], password }, 200)
    const owner = await authenticate('register', { fullName: 'Fictional Patient', email: emails[1], password }, 201)
    const other = await authenticate('register', { fullName: 'Fictional Other', email: emails[2], password }, 201)
    await verifiedPatient(prisma, emails[1], true)
    await verifiedPatient(prisma, emails[2], true)
    const { id: profile } = await read('/account/profile', owner)
    profiles.push(profile, (await read('/account/profile', other)).id)
    const adminPath = '/admin/patients/' + profile + '/routine-progress'
    const empty = await read('/account/routine', owner)
    assert.equal(empty.day.plan, null)
    assert.equal(empty.week.length, 7)
    assert.equal(empty.timeZone, 'America/New_York')
    assert.equal(clinicDateKey(new Date('2026-03-08T04:59:59Z')), '2026-03-07')
    assert.equal(clinicDateKey(new Date('2026-03-08T05:00:00Z')), '2026-03-08')
    assert.equal(clinicDateKey(new Date('2026-03-09T03:59:59Z')), '2026-03-08')
    assert.equal(clinicDateKey(new Date('2026-03-09T04:00:00Z')), '2026-03-09')
    const today = empty.today
    const shift = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86_400_000).toISOString().slice(0, 10)
    const yesterday = shift(-1)
    const weekday = new Date(today + 'T00:00:00Z').getUTCDay()
    const plan = await prisma.carePlan.create({
      data: {
        patientProfileId: profile, adminId, title: 'Synthetic First Routine', instructions: '', precautions: '',
        publishedAt: new Date(shift(-4) + 'T15:00:00Z'), status: 'ACTIVE',
        steps: { create: [
          { product: 'Fictional daily product', instructions: 'Test instructions', frequency: 'Daily',
            weekdays: [0, 1, 2, 3, 4, 5, 6], position: 0, routine: 'MORNING' },
          { product: 'Fictional other weekday', instructions: '', frequency: 'Weekly',
            weekdays: [(weekday + 1) % 7], position: 1, routine: 'MORNING' },
          { product: 'Fictional interval product', instructions: '', frequency: 'Every other day',
            repeatEveryDays: 2, position: 0, routine: 'EVENING' },
        ] },
      },
      include: { steps: true },
    })
    const morning = plan.steps.find(({ product }) => product === 'Fictional daily product')
    const off = plan.steps.find(({ product }) => product === 'Fictional other weekday')
    const evening = plan.steps.find(({ routine }) => routine === 'EVENING')
    const put = (date, stepId, completed, cookie = owner, requestOrigin = origin) =>
      request('/account/routine/' + date + '/steps/' + stepId, { method: 'PUT', data: { completed }, cookie, requestOrigin })
    assert.equal((await request('/account/routine')).status, 401)
    assert.equal((await request('/account/routine', { cookie: admin })).status, 403)
    assert.equal((await request(adminPath, { cookie: other })).status, 403)
    assert.equal((await put(today, morning.id, true, other)).status, 409)
    assert.equal((await put(today, morning.id, true, owner, 'https://untrusted.example.test')).status, 403)
    assert.equal((await put(shift(1), morning.id, true)).status, 400)
    assert.equal((await put('2026-02-30', morning.id, true)).status, 400)
    assert.equal((await put(today, off.id, true)).status, 400)
    assert.equal((await put(yesterday, evening.id, true)).status, 400)

    const simultaneous = await Promise.all(Array.from({ length: 3 }, () => put(today, morning.id, true)))
    assert.ok(simultaneous.every(({ status }) => status === 204))
    const where = { patientProfileId: profile, carePlanStepId: morning.id }
    const reports = await prisma.routineCompletion.findMany({ where })
    assert.equal(reports.length, 1)
    assert.equal((await put(today, morning.id, true)).status, 204)
    const same = await prisma.routineCompletion.findFirstOrThrow({ where })
    assert.equal(same.completedAt.getTime(), reports[0].completedAt.getTime())
    assert.equal(same.updatedAt.getTime(), reports[0].updatedAt.getTime())
    assert.equal((await put(today, evening.id, false)).status, 204)
    assert.equal((await put(yesterday, morning.id, true)).status, 204)
    assert.equal((await request('/account/routine/' + today + '/feedback', {
      method: 'PUT', cookie: owner, data: { carePlanId: plan.id, text: 'Fictional feedback.' },
    })).status, 204)

    const current = await read('/account/routine', owner)
    assert.deepEqual(current.day.counts.all, { completed: 1, incomplete: 1, unscheduled: 1, unreported: 0 })
    assert.equal(current.day.feedback, 'Fictional feedback.')
    const history = await read(`/account/routine?date=${yesterday}`, owner)
    assert.ok(history.day.steps.some(({ id, state }) => id === evening.id && state === 'unscheduled'))
    const report = await read(`${adminPath}?from=${yesterday}&to=${today}`, admin)
    assert.equal(report.days[0].counts.morning.completed, 1)
    assert.equal(report.days[0].counts.evening.incomplete, 1)
    assert.equal(report.weekly.reduce((sum, item) => sum + item.counts.all.completed, 0), 2)
    assert.equal(report.monthly.reduce((sum, item) => sum + item.counts.all.completed, 0), 2)
    assert.equal(report.days[0].feedback, 'Fictional feedback.')
    assert.equal((await request(`${adminPath}?from=${shift(-93)}&to=${today}`, { cookie: admin })).status, 400)
    assert.equal((await read('/account/routine', other)).day.feedback, '')

    const prefix = '/admin/patients/' + profile + '/care-plans'
    const draft = await request(prefix, { method: 'POST', cookie: admin, data: {
      title: 'Synthetic Next Routine', instructions: '', precautions: '', visitRecordId: null, evening: [],
      morning: [{ product: 'Synthetic replacement', instructions: 'Test only.', frequency: 'Weekly', amount: null, weekdays: [weekday] }],
    } })
    assert.equal(draft.status, 201)
    const { id: nextId } = await draft.json()
    assert.equal((await request(prefix + '/' + nextId + '/publish', { method: 'POST', cookie: admin })).status, 204)

    const afterward = await read('/account/routine', owner)
    assert.equal(afterward.day.plan.id, nextId)
    assert.equal(afterward.day.counts.all.unreported, 1)
    assert.equal(afterward.day.earlierPlans[0].feedback, 'Fictional feedback.')
    assert.equal(afterward.day.earlierPlans[0].steps.length, 2)
    assert.equal((await read(`/account/routine?date=${yesterday}`, owner)).day.plan.id, plan.id)
    assert.equal((await put(today, morning.id, false)).status, 404)
    assert.equal((await request('/account/routine/' + today + '/feedback', {
      method: 'PUT', cookie: owner, data: { carePlanId: plan.id, text: 'Stale feedback.' },
    })).status, 409)
    assert.equal(await prisma.routineCompletion.count({ where: { carePlanId: plan.id } }), 3)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    try {
      const filter = { patientProfileId: { in: profiles } }
      if (adminId) await prisma.adminStatusChange.deleteMany({ where: { adminId } })
      await prisma.routineCompletion.deleteMany({ where: filter })
      await prisma.routineFeedback.deleteMany({ where: filter })
      await prisma.carePlanStep.deleteMany({ where: { carePlan: filter } })
      await prisma.carePlan.deleteMany({ where: filter })
      await prisma.patientProfile.deleteMany({ where: { id: { in: profiles } } })
      await prisma.user.deleteMany({ where: { email: { in: emails } } })
    } finally {
      await prisma.$disconnect()
    }
  }
})
