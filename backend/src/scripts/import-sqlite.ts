import { diagnostic } from '../logging.js'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { z } from 'zod'
import { prisma } from '../config/database.js'

const requestRows = z.array(z.object({
  id: z.uuid(),
  kind: z.enum(['appointment', 'callback']),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  created_at: z.iso.datetime(),
}))

const notificationRows = z.array(z.object({
  request_id: z.uuid(),
  channel: z.enum(['email', 'sms']),
  attempts: z.number().int().nonnegative(),
  next_attempt_at: z.number().int().nonnegative(),
  accepted_at: z.number().int().nonnegative().nullable(),
}))

function readSnapshot(path: string) {
  const sqlite = new DatabaseSync(path, { readOnly: true })
  try {
    sqlite.exec('BEGIN')
    const requests = requestRows.parse(sqlite.prepare(
      'SELECT id, kind, name, email, phone, created_at FROM requests',
    ).all())
    const hasQueue = sqlite.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'callback_notifications'",
    ).get()
    const notifications = hasQueue
      ? notificationRows.parse(sqlite.prepare(
        'SELECT request_id, channel, attempts, next_attempt_at, accepted_at FROM callback_notifications',
      ).all())
      : []
    const callbacks = new Set(requests.filter(({ kind }) => kind === 'callback').map(({ id }) => id))
    if (notifications.some(({ request_id }) => !callbacks.has(request_id))) {
      throw new Error('The SQLite notification queue contains a record without a matching callback.')
    }
    return { requests, notifications }
  } finally {
    sqlite.close()
  }
}

async function importSnapshot(path: string) {
  const { requests, notifications } = readSnapshot(path)
  const imported = await prisma.$transaction(async (tx) => {
    let requestCount = 0
    let notificationCount = 0

    for (const { created_at, ...data } of requests) {
      const createdAt = new Date(created_at)
      requestCount += (await tx.customerRequest.createMany({
        data: { ...data, createdAt, callbackStatus: data.kind === 'callback' ? 'PENDING' : null }, skipDuplicates: true,
      })).count
      const stored = await tx.customerRequest.findUniqueOrThrow({ where: { id: data.id } })
      if (stored.kind !== data.kind || stored.name !== data.name || stored.email !== data.email
        || stored.phone !== data.phone || stored.createdAt.getTime() !== createdAt.getTime()) {
        throw new Error('PostgreSQL request conflicts with SQLite request.')
      }
    }

    for (const row of notifications) {
      notificationCount += (await tx.callbackNotification.createMany({
        data: {
          requestId: row.request_id,
          channel: row.channel,
          attempts: row.attempts,
          nextAttemptAt: new Date(row.next_attempt_at),
          deliveryState: row.accepted_at === null ? 'QUARANTINED' : 'ACCEPTED',
          acceptedAt: row.accepted_at === null ? null : new Date(row.accepted_at),
        },
        skipDuplicates: true,
      })).count
    }
    return { requestCount, notificationCount }
  }, { timeout: 120_000 })

  console.log(`Verified ${requests.length} SQLite requests and ${notifications.length} notification rows. Imported ${imported.requestCount} requests and ${imported.notificationCount} notification rows.`)
}

try {
  await importSnapshot(resolve(process.argv[2] ?? process.env.VIVADERMA_DB_PATH ?? 'data/vivaderma.sqlite'))
} catch (error) {
  if (error instanceof z.ZodError) {
    console.error('SQLite import failed: source rows did not match the expected schema.')
  } else if (error instanceof Error && error.message.startsWith('PostgreSQL request conflicts')) {
    diagnostic('process', 'IMPORT_CONFLICT', 'error')
  } else {
    console.error('SQLite import failed. Check the source path, PostgreSQL connection, and applied migrations.')
  }
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
