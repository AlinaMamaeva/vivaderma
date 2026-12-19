import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import pg from 'pg'

// Run in a fresh disposable migrated database, like the existing functional suites.
test('Prisma relation reads use supported pg pipelining and preserve transaction ordering', { timeout: 30000 }, async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  Object.assign(process.env, { DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, NODE_ENV: 'test' })
  const { prisma, corePoolMetrics } = await import('../dist/config/database.js')
  const busyWarnings = []
  const onWarning = warning => {
    if (warning.message.startsWith('Calling client.query() when the client is already executing a query')) busyWarnings.push(warning)
  }
  process.on('warning', onWarning)
  const id = randomUUID()
  const data = { id, fullName: 'Fictional driver fixture', email: `${id}@example.test`, passwordHash: 'x'.repeat(60) }
  const where = { id }
  const committedName = 'Committed fictional value'
  const include = { sessions: true, accountActions: true, orders: true, notifications: true, smsJobs: true, patientProfile: true }
  try {
    await prisma.user.create({ data })
    const result = await prisma.$transaction(async tx => {
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`
      await tx.user.update({ where, data: { fullName: committedName } })
      // Prisma's internal join plan dispatches these independent child reads together.
      const user = await tx.user.findUniqueOrThrow({ where, include })
      assert.deepEqual(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`, [{ pid }])
      return user
    })
    assert.equal(result.fullName, committedName)
    for (const relation of ['sessions', 'accountActions', 'orders', 'notifications', 'smsJobs']) assert.deepEqual(result[relation], [])
    assert.equal(result.patientProfile, null)
    assert.equal((await prisma.user.findUniqueOrThrow({ where })).fullName, committedName)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(busyWarnings.length, 0, 'relation reads must not use the deprecated busy-client queue')

    await assert.rejects(prisma.$transaction(async tx => {
      await tx.user.update({ where, data: { fullName: 'Aborted fictional value' } })
      throw new Error('deliberate rollback')
    }), /deliberate rollback/)
    await assert.rejects(prisma.$transaction(async tx => {
      await tx.user.update({ where, data: { fullName: 'Duplicate fictional value' } })
      await tx.user.create({ data: { ...data, id: randomUUID() } })
    }), error => error.code === 'P2002')
    assert.equal((await prisma.user.findUniqueOrThrow({ where })).fullName, committedName)

    await prisma.$disconnect()
    assert.deepEqual(await prisma.$queryRaw`SELECT 1::int AS value`, [{ value: 1 }])
    assert.ok(corePoolMetrics().total >= 1)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(busyWarnings.length, 0)
  } finally {
    process.off('warning', onWarning)
    await prisma.$disconnect()
  }
})

test('An unrelated transaction cannot commit a timed-out transaction write', { timeout: 30000 }, async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  Object.assign(process.env, { DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, NODE_ENV: 'test' })
  const { prisma } = await import('../dist/config/database.js')
  const fixture = fullName => {
    const id = randomUUID()
    return { id, fullName, email: `${id}@example.test`, passwordHash: 'x'.repeat(60) }
  }
  const first = fixture('Original fictional value')
  const second = fixture('Independent fictional value')
  const failedName = 'Timed out fictional value'
  const committedName = 'Independently committed fictional value'
  const include = { sessions: true, accountActions: true, orders: true, notifications: true, smsJobs: true, patientProfile: true }
  const observer = new pg.Client({ connectionString: process.env.AUTH_TEST_DATABASE_URL })
  const pid = async client => (await client.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid
  const nameFromObserver = async id => (await observer.query('SELECT full_name FROM users WHERE id = $1', [id])).rows[0].full_name
  let timedOutPid
  await observer.connect()
  try {
    await prisma.user.createMany({ data: [first, second] })
    // Stall one child of the relation fan-out after an earlier transaction write.
    // The observer uses its own database connection independently of Prisma.
    await observer.query('BEGIN')
    try {
      await observer.query('LOCK TABLE auth_sessions IN ACCESS EXCLUSIVE MODE')
      const start = performance.now()
      await assert.rejects(prisma.$transaction(async tx => {
        timedOutPid = await pid(tx)
        await tx.user.update({ where: { id: first.id }, data: { fullName: failedName } })
        await tx.user.findUniqueOrThrow({ where: { id: first.id }, include })
      }, { timeout: 8000 }))
      assert.ok(performance.now() - start >= 2500)
    } finally {
      await observer.query('ROLLBACK')
    }
    assert.equal(await nameFromObserver(first.id), first.fullName)
    const pooledRead = await prisma.user.findUniqueOrThrow({ where: { id: first.id } })
    const unrelatedPid = await prisma.$transaction(async tx => {
      const current = await pid(tx)
      await tx.user.update({ where: { id: second.id }, data: { fullName: committedName } })
      return current
    })
    // Check the durable outcome after the unrelated transaction commits, even
    // if the preceding pooled read had already exposed the failed write.
    assert.equal(await nameFromObserver(second.id), committedName)
    assert.equal(await nameFromObserver(first.id), first.fullName, 'an unrelated commit persisted a failed transaction write')
    assert.equal(pooledRead.fullName, first.fullName, 'a pooled read exposed a failed transaction write')
    assert.notEqual(unrelatedPid, timedOutPid, 'a timed-out backend was reused')
  } finally {
    try { await observer.end() }
    finally { await prisma.$disconnect() }
  }
})
