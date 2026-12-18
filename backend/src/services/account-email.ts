import { diagnostic } from '../logging.js'
import { sendResendEmail } from './notification-senders.js'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { environment as env } from '../config/environment.js'
import { prisma } from '../config/database.js'
import type { AccountAction, AccountActionKind, Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'

export function accountEmailMode() {
  const value = env.ACCOUNT_EMAIL_ORIGIN
  if (!value || !env.ACCOUNT_EMAIL_SECRET) return 'disabled'
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== value || url.username || url.password || !env.CORS_ORIGINS.includes(value)) return 'disabled'
  if (env.ACCOUNT_EMAIL_PROVIDER === 'mock' && ['development', 'test'].includes(process.env.NODE_ENV ?? '') &&
    (url.protocol === 'https:' || local && url.protocol === 'http:')) return 'mock'
  if (env.ACCOUNT_EMAIL_PROVIDER === 'resend' && env.ACCOUNT_EMAIL_APPROVED === 'true' && url.protocol === 'https:' &&
    !local && env.ACCOUNT_EMAIL_FROM && env.ACCOUNT_RESEND_API_KEY) return 'resend'
  return 'disabled'
}

export const digestAction = (token: string) => createHash('sha256').update(token).digest('hex')
export function deriveAccountToken(id: string, kind: AccountActionKind) {
  if (!env.ACCOUNT_EMAIL_SECRET) throw new HttpError(503, 'EMAIL_UNAVAILABLE', 'Account email is unavailable.')
  return createHmac('sha256', Buffer.from(env.ACCOUNT_EMAIL_SECRET, 'hex')).update('vivaderma:account-email:' + kind + ':' + id).digest('base64url')
}

export function currentAccountDigest(action: Pick<AccountAction, 'id' | 'kind' | 'digest'>) {
  return !!env.ACCOUNT_EMAIL_SECRET && !!action.digest && action.digest === digestAction(deriveAccountToken(action.id, action.kind))
}

export async function enqueueAccountEmail(tx: Prisma.TransactionClient, input: {
  kind: AccountActionKind; userId?: string; patientId?: string; email: string; language?: 'en' | 'ru'
}) {
  const id = randomUUID()
  const { kind } = input
  const minutes = kind === 'VERIFY' ? env.ACCOUNT_VERIFY_MINUTES : kind === 'RESET' ? env.ACCOUNT_RESET_MINUTES
    : kind === 'INVITE' ? 60 * env.ACCOUNT_INVITE_HOURS : 360
  return tx.accountAction.create({ data: {
    ...input, id, expiresAt: new Date(Date.now() + minutes * 60000),
    digest: kind === 'PASSWORD_CHANGED' ? null : digestAction(deriveAccountToken(id, kind)),
    delivery: { create: {} },
  } })
}

export function accountEmailTemplate(action: Pick<AccountAction, 'id' | 'kind' | 'email' | 'language'>) {
  const english = {
    VERIFY: ['Verify your email', 'Confirm your email address to continue.'],
    RESET: ['Reset your password', 'Use the link below to choose a new password.'],
    INVITE: ['Your account invitation', 'Sign in or create an account to accept your invitation.'],
    PASSWORD_CHANGED: ['Your password changed', 'Your password was changed and active sessions were signed out. Contact the clinic if you did not make this change.'],
  } as const
  const russian = {
    VERIFY: ['Подтвердите почту', 'Подтвердите адрес электронной почты, чтобы продолжить.'],
    RESET: ['Сброс пароля', 'Откройте ссылку, чтобы задать новый пароль.'],
    INVITE: ['Приглашение в личный кабинет', 'Войдите или создайте аккаунт, чтобы принять приглашение.'],
    PASSWORD_CHANGED: ['Ваш пароль изменён', 'Пароль изменён, выполнен выход из всех сессий. Если вы этого не делали, свяжитесь с клиникой.'],
  } as const
  const [subject, body] = (action.language === 'ru' ? russian : english)[action.kind]
  const paths = { VERIFY: '/verify-email', RESET: '/reset-password', INVITE: '/accept-invitation' }
  const link = action.kind === 'PASSWORD_CHANGED' ? '' : '\n\n' + env.ACCOUNT_EMAIL_ORIGIN + paths[action.kind] +
    '#token=' + deriveAccountToken(action.id, action.kind)
  return { to: action.email, subject: 'Viva Derma — ' + subject, text: body + link + '\n\nViva Derma' }
}

type EmailSender = (id: string, message: ReturnType<typeof accountEmailTemplate>) => Promise<Response>
function resend(id: string, message: ReturnType<typeof accountEmailTemplate>) {
  return sendResendEmail(env.ACCOUNT_RESEND_API_KEY!, 'account-email/' + id,
    { ...message, from: env.ACCOUNT_EMAIL_FROM!, to: [message.to] })
}

export async function processAccountEmails(limit = 10, sender?: EmailSender) {
  const mode = accountEmailMode()
  if (mode === 'disabled') return
  const send = sender ?? (mode === 'resend' ? resend : async () => new Response(null, { status: 202 }))
  for (let i = 0; i < limit; i++) {
    const leaseId = randomUUID()
    const [job] = await prisma.$queryRaw<{ action_id: string; attempts: number }[]>`
      WITH claimed AS (
        SELECT action_id FROM account_email_jobs
        WHERE status IN ('PENDING', 'PROCESSING') AND due_at <= NOW() AND attempts < 5
        ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE account_email_jobs SET status = 'PROCESSING', attempts = attempts + 1,
        lease_id = ${leaseId}::uuid, due_at = NOW() + interval '90 seconds'
      FROM claimed WHERE account_email_jobs.action_id = claimed.action_id
      RETURNING account_email_jobs.action_id, account_email_jobs.attempts`
    if (!job) break
    const where = { actionId: job.action_id, leaseId }
    const action = await prisma.accountAction.findUnique({ where: { id: job.action_id } })
    if (!action || action.state !== 'PENDING' || action.expiresAt <= new Date() ||
      (action.kind !== 'PASSWORD_CHANGED' && !currentAccountDigest(action))) {
      await prisma.accountEmailJob.updateMany({ where, data: { status: 'CANCELLED', leaseId: null } })
      continue
    }
    if (job.attempts > 1 && +action.createdAt < Date.now() - 23 * 3600000) {
      await prisma.accountEmailJob.updateMany({ where, data: { status: 'FAILED', leaseId: null } })
      continue
    }
    let status: 'SENT' | 'FAILED' | 'PENDING'
    try {
      const response = await send(action.id, accountEmailTemplate(action))
      status = response.ok ? 'SENT' : response.status === 429 || response.status === 409 || response.status >= 500 ? 'PENDING' : 'FAILED'
      await response.body?.cancel()
    } catch { status = 'PENDING' }
    if (status !== 'SENT') {
      diagnostic('provider', 'ACCOUNT_EMAIL_FAILED', status === 'FAILED' || job.attempts >= 5 ? 'error' : 'warn',
        { channel: 'email', attempt: job.attempts })
    }
    await prisma.accountEmailJob.updateMany({ where, data: {
      status: status === 'PENDING' && job.attempts >= 5 ? 'FAILED' : status, leaseId: null,
      dueAt: new Date(Date.now() + 60000 * 2 ** (job.attempts - 1)),
    } })
  }
  await prisma.accountEmailJob.updateMany({ where: { status: 'PROCESSING', attempts: { gte: 5 }, dueAt: { lte: new Date() } },
    data: { status: 'FAILED', leaseId: null } })
}
