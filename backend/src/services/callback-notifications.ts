import { diagnostic } from '../logging.js'
import { prisma } from '../config/database.js'
import type { NotificationChannel } from '../generated/prisma/client.js'
import { notificationSenders } from './notification-senders.js'

const maxAttempts = 6
const leaseMs = 60_000
const pollMs = 5_000

export function createCallbackWorker(env = process.env, fetchRequest = fetch) {
  const channels = notificationSenders(env, fetchRequest)
  let active: Promise<void> | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  async function deliver(channel: ReturnType<typeof notificationSenders>[number]) {
    const now = new Date()
    const leaseUntil = new Date(now.getTime() + leaseMs)
    const [job] = await prisma.$queryRaw<{ requestId: string; attempts: number }[]>`
      WITH eligible AS (
        SELECT request_id, channel FROM callback_notifications
        WHERE channel = ${channel.name}::"NotificationChannel"
          AND accepted_at IS NULL AND attempts < ${maxAttempts} AND next_attempt_at <= ${now}
        ORDER BY next_attempt_at, request_id
        LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE callback_notifications AS n
      SET attempts = n.attempts + 1, next_attempt_at = ${leaseUntil}
      FROM eligible
      WHERE n.request_id = eligible.request_id AND n.channel = eligible.channel
      RETURNING n.request_id AS "requestId", n.attempts
    `
    if (!job) return

    const where = { requestId: job.requestId, channel: channel.name, attempts: job.attempts }
    const fields = { context: {}, channel: channel.name, attempt: job.attempts }
    let accepted = false
    try {
      const details = await prisma.customerRequest.findUniqueOrThrow({
        where: { id: job.requestId },
        select: { name: true, email: true, phone: true },
      })
      const response = await channel.send(job.requestId, details)
      accepted = response.ok
      await response.body?.cancel().catch(() => {})
    } catch {
      diagnostic('provider', 'CALLBACK_SEND_FAILED', 'warn', fields)
    }

    if (accepted) {
      await prisma.callbackNotification.updateMany({ where, data: { acceptedAt: new Date() } })
      return
    }

    const retryDelay = 30_000 * 2 ** (job.attempts - 1)
    await prisma.callbackNotification.updateMany({
      where, data: { nextAttemptAt: new Date(Date.now() + retryDelay) },
    })
    const exhausted = job.attempts >= maxAttempts
    diagnostic('provider', exhausted ? 'CALLBACK_EXHAUSTED' : 'CALLBACK_RETRY', exhausted ? 'error' : 'warn', fields)
  }

  function processPending() {
    active ??= Promise.allSettled(channels.map(deliver)).then((results) => {
      if (results.some((result) => result.status === 'rejected')) {
        diagnostic('worker', 'CALLBACK_QUEUE_FAILED', 'error')
      }
    }).finally(() => { active = undefined })
    return active
  }

  return {
    processPending,
    start() {
      const expected: NotificationChannel[] = ['email', 'sms']
      for (const name of expected) {
        if (!channels.some((channel) => channel.name === name)) {
          diagnostic('provider', 'CALLBACK_UNCONFIGURED', 'info', { channel: name })
        }
      }
      if (!channels.length || timer) return
      void processPending()
      timer = setInterval(() => { void processPending() }, pollMs)
      timer.unref()
    },
    async stop() {
      clearInterval(timer)
      timer = undefined
      await active
    },
  }
}
