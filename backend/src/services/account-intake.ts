import { createHmac } from 'node:crypto'
import { environment as env } from '../config/environment.js'
import { prisma } from '../config/database.js'
import type { AccountIntakeKind, Prisma } from '../generated/prisma/client.js'
import { accountEmailMode, enqueueAccountEmail } from './account-email.js'
import { HttpError } from '../middleware/errors.js'
import { diagnostic } from '../logging.js'

const shardCapacity = 128
const queueLifetime = 15 * 60_000
const cooldown = 60_000

function emailDigest(email: string): Buffer {
  const secret = env.ACCOUNT_EMAIL_SECRET
  if (!secret) throw new HttpError(503, 'EMAIL_UNAVAILABLE', 'Please try again shortly.')
  return createHmac('sha256', Buffer.from(secret, 'hex')).update('vivaderma:email-intake:v1:' + email).digest()
}

export async function lockRegistrationEmail(tx: Prisma.TransactionClient, email: string) {
  // A distinct namespace from the queue and existing account locks.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(740921, ${emailDigest(email).readInt32BE()}::int)`
}

/** Same bounded exact-key path for used and unused email addresses. No
 * synchronous account lookup or delivery. The shard lock bounds inserts
 * without exposing one process-wide queue lock to unrelated traffic. */
export async function requestPublicAccountEmail(kind: AccountIntakeKind, email: string, language: 'en' | 'ru') {
  if (accountEmailMode() === 'disabled') return
  const digest = emailDigest(email)
  const emailDigestHex = digest.toString('hex')
  const shard = digest[0] & 63
  const key = { kind, emailDigest: emailDigestHex }
  try {
    await prisma.$transaction(async tx => {
      const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(740920, ${shard * 2 + (kind === 'RESET' ? 1 : 0)}::int) AS acquired
      `
      if (!lock.acquired) throw new HttpError(503, 'EMAIL_BUSY', 'Please try again shortly.')
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`
      const existing = await tx.accountEmailIntake.findUnique({ where: { kind_emailDigest: key } })
      if (existing && existing.expiresAt > now &&
          (!existing.processedAt || +existing.requestedAt > +now - cooldown)) return
      // Expired rows do not prevent admission when the worker is behind.
      await tx.$executeRaw`DELETE FROM account_email_intake WHERE ctid IN (
        SELECT ctid FROM account_email_intake WHERE kind = ${kind}::"AccountIntakeKind" AND shard = ${shard}
          AND expires_at <= ${now} ORDER BY expires_at LIMIT 128 FOR UPDATE SKIP LOCKED
      )`
      if ((!existing || existing.expiresAt <= now) &&
          await tx.accountEmailIntake.count({ where: { kind, shard } }) >= shardCapacity) {
        throw new HttpError(503, 'EMAIL_BUSY', 'Please try again shortly.')
      }
      const data = { kind, emailDigest: emailDigestHex, shard, email, language,
        requestedAt: now, dueAt: now, attempts: 0, expiresAt: new Date(+now + queueLifetime), processedAt: null }
      await tx.accountEmailIntake.upsert({ where: { kind_emailDigest: key }, create: data, update: data })
    }, { maxWait: 1000, timeout: 3000 })
  } catch (error) {
    if (error instanceof HttpError) throw error
    diagnostic('worker', 'ACCOUNT_EMAIL_QUEUE_FAILED', 'error')
    // No positive acknowledgement when the durable request cannot be queued.
    throw new HttpError(503, 'EMAIL_UNAVAILABLE', 'Please try again shortly.')
  }
}

type Intake = { kind: AccountIntakeKind; emailDigest: string; email: string; language: string; requestedAt: Date }
async function handleIntake(tx: Prisma.TransactionClient, job: Intake) {
  const language = job.language === 'ru' ? 'ru' : 'en'
  const now = new Date()
  if (job.kind === 'REGISTER') {
    await lockRegistrationEmail(tx, job.email)
    const account = await tx.user.findUnique({ where: { email: job.email }, select: { id: true } })
    if (account) {
      // Existing accounts receive neutral access guidance only, never a new
      // signup token, password reset or unauthenticated account mutation.
      const recent = await tx.accountAction.count({ where: { kind: 'ACCOUNT_ACCESS', email: job.email,
        createdAt: { gt: new Date(+now - 15 * 60_000) } } })
      if (!recent) await enqueueAccountEmail(tx, { kind: 'ACCOUNT_ACCESS', email: job.email, language, userId: account.id })
    } else {
      const recent = await tx.accountAction.count({ where: { kind: 'REGISTER', email: job.email,
        createdAt: { gt: new Date(+now - cooldown) } } })
      if (!recent) await enqueueAccountEmail(tx, { kind: 'REGISTER', email: job.email, language })
    }
    return
  }

  const account = await tx.user.findUnique({ where: { email: job.email }, select: { id: true } })
  if (!account) return
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${account.id}::uuid FOR UPDATE`
  const current = await tx.user.findUnique({ where: { id: account.id }, select: { id: true, email: true, role: true } })
  if (current?.email !== job.email || current.role !== 'PATIENT') return
  const recent = await tx.accountAction.count({ where: { kind: 'RESET', userId: current.id,
    createdAt: { gt: new Date(+now - cooldown) } } })
  // Do not revoke active reset links in response to an unauthenticated
  // resend. A successful password change still revokes all remaining links.
  if (!recent) await enqueueAccountEmail(tx, { kind: 'RESET', email: job.email, language, userId: current.id })
}

/** Claim and create the existing durable email action/job in one transaction.
 * Multiple workers cannot process a queue row twice. A failed transaction
 * leaves the job pending and the queue deadline bounds retry duration. */
export async function processAccountIntake(limit = 10) {
  // Clean bounded expired queue entries and unconsumed anonymous signup
  // actions. Account-linked historical actions remain intact.
  await prisma.$executeRaw`DELETE FROM account_email_intake WHERE ctid IN (
    SELECT ctid FROM account_email_intake WHERE expires_at <= clock_timestamp()
    ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
  )`
  await prisma.$executeRaw`DELETE FROM account_actions WHERE id IN (
    SELECT id FROM account_actions WHERE kind='REGISTER' AND user_id IS NULL AND expires_at <= clock_timestamp()
    ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
  )`
  // Retain account-linked action history, but expired notifications
  // must leave the active delivery queue even while providers are disabled.
  await prisma.$executeRaw`UPDATE account_email_jobs SET status='CANCELLED', lease_id=NULL WHERE action_id IN (
    SELECT j.action_id FROM account_email_jobs j JOIN account_actions a ON a.id=j.action_id
    WHERE a.kind IN ('REGISTER','RESET','ACCOUNT_ACCESS') AND a.expires_at <= clock_timestamp()
      AND j.status IN ('PENDING','PROCESSING')
    ORDER BY a.expires_at LIMIT 1000 FOR UPDATE OF j SKIP LOCKED
  )`
  if (accountEmailMode() === 'disabled') return
  let failures = 0
  for (let i = 0; i < Math.min(10, limit); i++) {
    let selected: Intake | undefined
    try {
      const claimed = await prisma.$transaction(async tx => {
        const [job] = await tx.$queryRaw<Intake[]>`
          SELECT kind::text AS kind, email_digest AS "emailDigest", email, language,
            requested_at AS "requestedAt" FROM account_email_intake
          WHERE processed_at IS NULL AND attempts < 5 AND due_at <= clock_timestamp()
            AND expires_at > clock_timestamp()
          ORDER BY due_at, requested_at LIMIT 1 FOR UPDATE SKIP LOCKED
        `
        if (!job) return false
        selected = job
        await handleIntake(tx, job)
        await tx.accountEmailIntake.update({ where: { kind_emailDigest: { kind: job.kind, emailDigest: job.emailDigest } },
          data: { processedAt: new Date() } })
        return true
      }, { maxWait: 1000, timeout: 4000 })
      if (!claimed) break
    } catch {
      failures++
      diagnostic('worker', 'ACCOUNT_EMAIL_QUEUE_FAILED', 'error')
      if (!selected) return { failures }
      // Back off an individual failed job instead of starving all newer
      // requests. The original action transaction rolled back. Only this
      // unchanged pending generation can receive the retry update.
      await prisma.accountEmailIntake.updateMany({ where: {
        kind: selected.kind, emailDigest: selected.emailDigest, requestedAt: selected.requestedAt,
        processedAt: null, attempts: { lt: 5 },
      }, data: { attempts: { increment: 1 }, dueAt: new Date(Date.now() + 30_000) } })
    }
  }
  return { failures }
}
