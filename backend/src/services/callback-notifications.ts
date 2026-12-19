import { createPeriodicWorker } from '../operations/workers.js'
import { diagnostic } from '../logging.js'
import { prisma } from '../config/database.js'
import type { NotificationChannel } from '../generated/prisma/client.js'
import { callbackBinding, callbackMaxAgeMs, sendCallback, type ClaimedAlert } from './notification-senders.js'

const maxAttempts = 6
const leaseMs = 60_000
const pollMs = 5_000
const channels = ['email', 'sms'] as const

export function createCallbackWorker(env = process.env, fetchRequest = fetch, enabled = true) {

  async function deliver(channel: NotificationChannel) {
    const now = new Date()
    const binding = callbackBinding(channel, env)
    // A crashed sender might have reached the provider. Never reclaim its job.
    const orphaned = await prisma.callbackNotification.updateMany({
      where: { channel, deliveryState: 'SENDING', nextAttemptAt: { lte: now } },
      data: { deliveryState: 'AMBIGUOUS' },
    })
    if (orphaned.count) diagnostic('provider', 'CALLBACK_AMBIGUOUS', 'error', { channel })

    // Sweep even when disabled, including jobs still waiting for their retry.
    const expired = await prisma.callbackNotification.updateMany({
      where: { channel, deliveryState: 'PENDING', ...(binding ? {
        OR: [
          { policyHash: { not: binding } }, { attempts: { gte: maxAttempts } },
          { request: { createdAt: { lte: new Date(+now - callbackMaxAgeMs) } } },
        ],
      } : {}) },
      data: { deliveryState: 'QUARANTINED' },
    })
    if (expired.count) diagnostic('provider', 'CALLBACK_QUARANTINED', 'warn', { channel })
    if (!binding) return orphaned.count

    // Commit the exclusive SENDING transition before any external I/O.
    const [job] = await prisma.$queryRaw<ClaimedAlert[]>`
      WITH eligible AS (
        SELECT n.delivery_key, r.created_at
        FROM callback_notifications n JOIN customer_requests r ON r.id = n.request_id
        WHERE n.channel = ${channel}::"NotificationChannel" AND n.delivery_state = 'PENDING'
          AND n.policy_hash = ${binding} AND n.accepted_at IS NULL AND n.attempts < ${maxAttempts}
          AND n.next_attempt_at <= ${now} AND r.kind = 'callback'
        ORDER BY n.next_attempt_at, n.request_id
        LIMIT 1 FOR UPDATE OF n SKIP LOCKED
      )
      UPDATE callback_notifications n
      SET delivery_state = 'SENDING', attempts = n.attempts + 1, next_attempt_at = ${new Date(+now + leaseMs)}
      FROM eligible WHERE n.delivery_key = eligible.delivery_key
      RETURNING n.delivery_key AS "deliveryKey", n.policy_hash AS "policyHash", n.channel,
        n.attempts, n.next_attempt_at AS "leaseUntil", eligible.created_at AS "createdAt"
    `
    if (!job) return orphaned.count
    const fields = { context: {}, channel, attempt: job.attempts }
    const where = { deliveryKey: job.deliveryKey, attempts: job.attempts, deliveryState: 'SENDING' as const }
    let status: number | undefined
    try {
      const response = await sendCallback(job, env, fetchRequest)
      if (!response) {
        await prisma.callbackNotification.updateMany({ where, data: { deliveryState: 'QUARANTINED' } })
        diagnostic('provider', 'CALLBACK_QUARANTINED', 'warn', fields)
        return orphaned.count
      }
      status = response.status
      await response.body?.cancel().catch(() => {})
    } catch {
      diagnostic('provider', 'CALLBACK_SEND_FAILED', 'warn', fields)
    }

    if (status && status >= 200 && status < 300) {
      const result = await prisma.callbackNotification.updateMany({
        where, data: { deliveryState: 'ACCEPTED', acceptedAt: new Date() },
      })
      if (result.count) diagnostic('provider', 'CALLBACK_ACCEPTED', 'info', fields)
      return orphaned.count
    }
    // Only a definitive rate-limit rejection is safe for automatic resubmission.
    if (status === 429 && job.attempts < maxAttempts) {
      const nextAttemptAt = new Date(Date.now() + 30_000 * 2 ** (job.attempts - 1))
      const eligible = callbackBinding(channel, env) === binding && +nextAttemptAt < +job.createdAt + callbackMaxAgeMs
      await prisma.callbackNotification.updateMany({
        where, data: { nextAttemptAt, deliveryState: eligible ? 'PENDING' : 'QUARANTINED' },
      })
      diagnostic('provider', eligible ? 'CALLBACK_RETRY' : 'CALLBACK_QUARANTINED', 'warn', fields)
      return orphaned.count + 1
    }
    const rejected = status && status >= 400 && status < 500 && status !== 408 && status !== 409
    await prisma.callbackNotification.updateMany({ where, data: { deliveryState: rejected ? 'FAILED' : 'AMBIGUOUS' } })
    diagnostic('provider', !rejected ? 'CALLBACK_AMBIGUOUS' : status === 429 ? 'CALLBACK_EXHAUSTED' : 'CALLBACK_REJECTED',
      'error', fields)
    return orphaned.count + 1
  }

  const worker = createPeriodicWorker('callbacks', pollMs, async () => {
    const results = await Promise.allSettled(channels.map(deliver))
    const rejected = results.filter(result => result.status === 'rejected').length
    const failures = results.reduce((count, result) => count + (result.status === 'fulfilled' ? result.value : 1), 0)
    if (rejected) diagnostic('worker', 'CALLBACK_QUEUE_FAILED', 'error')
    return { failures }
  }, 'CALLBACK_QUEUE_FAILED', enabled)
  let announced = false
  return {
    processPending: worker.run,
    start() {
      if (!announced) {
        announced = true
        for (const channel of channels) {
          if (!callbackBinding(channel, env)) diagnostic('provider', 'CALLBACK_UNCONFIGURED', 'info', { channel })
        }
      }
      worker.start()
    },
    stop: worker.stop,
  }
}
