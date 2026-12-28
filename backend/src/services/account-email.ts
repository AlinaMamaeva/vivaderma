import { chargeAttempt } from './provider-budget.js'
import { diagnostic } from '../logging.js'
import { sendResendEmail } from './notification-senders.js'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { hostedCare, hostedBooking, environment as env } from '../config/environment.js'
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

const linkless = (kind: AccountActionKind) => kind === 'APPOINTMENT_NOTICE' || kind === 'PASSWORD_CHANGED' || kind === 'ACCOUNT_ACCESS'

export const digestAction = (token: string) => createHash('sha256').update(token).digest('hex')
export function deriveAccountToken(id: string, kind: AccountActionKind, email?: string) {
  if (!env.ACCOUNT_EMAIL_SECRET) throw new HttpError(503, 'EMAIL_UNAVAILABLE', 'Account email is unavailable.')
  // Preserve the exact derivation of historical VERIFY/RESET/INVITE links.
  // A new signup proof also cryptographically binds the normalized address.
  const binding = kind === 'REGISTER' ? 'register-v1:' + id + ':' + (email ?? '') : kind + ':' + id
  return createHmac('sha256', Buffer.from(env.ACCOUNT_EMAIL_SECRET, 'hex')).update('vivaderma:account-email:' + binding).digest('base64url')
}

export function currentAccountDigest(action: Pick<AccountAction, 'id' | 'kind' | 'digest' | 'email'>) {
  return !!env.ACCOUNT_EMAIL_SECRET && !!action.digest && action.digest === digestAction(deriveAccountToken(action.id, action.kind, action.email))
}

export async function enqueueAccountEmail(tx: Prisma.TransactionClient, input: {
  kind: AccountActionKind; userId?: string; patientId?: string; email: string; language?: 'en' | 'ru'
}) {
  const id = randomUUID()
  const { kind } = input
  const minutes = kind === 'APPOINTMENT_NOTICE' ? 30 : kind === 'VERIFY' ? env.ACCOUNT_VERIFY_MINUTES : kind === 'RESET' ? env.ACCOUNT_RESET_MINUTES
    : kind === 'INVITE' ? 60 * env.ACCOUNT_INVITE_HOURS : (kind === 'REGISTER' || kind === 'ACCOUNT_ACCESS') ? 30 : 360
  return tx.accountAction.create({ data: {
    ...input, id, expiresAt: new Date(Date.now() + minutes * 60000),
    digest: linkless(kind) ? null : digestAction(deriveAccountToken(id, kind, input.email)),
    delivery: { create: {} },
  } })
}

export function accountEmailTemplate(action: Pick<AccountAction, 'id' | 'kind' | 'email' | 'language'>) {
  const english = {
    APPOINTMENT_NOTICE: ['Account update', 'Sign in to your account to review a new update.'],
    VERIFY: ['Verify your email', 'Confirm your email address to continue.'],
    RESET: ['Reset your password', 'Use the link below to choose a new password.'],
    INVITE: ['Your account invitation', 'Sign in or create an account to accept your invitation.'],
    REGISTER: ['Complete your registration', 'Use the secure link below to verify your email and choose your account details.'],
    ACCOUNT_ACCESS: ['Access your Viva Derma account', 'If you requested account access, visit the sign-in page. If needed, request a password reset.'],
    PASSWORD_CHANGED: ['Your password changed', 'Your password was changed and active sessions were signed out. Contact the clinic if you did not make this change.'],
  } as const
  const russian = {
    APPOINTMENT_NOTICE: ['Обновление', 'Войдите в личный кабинет, чтобы посмотреть обновление.'],
    VERIFY: ['Подтвердите почту', 'Подтвердите адрес электронной почты, чтобы продолжить.'],
    RESET: ['Сброс пароля', 'Откройте ссылку, чтобы задать новый пароль.'],
    INVITE: ['Приглашение в личный кабинет', 'Войдите или создайте аккаунт, чтобы принять приглашение.'],
    REGISTER: ['Завершите регистрацию', 'Откройте безопасную ссылку, чтобы подтвердить адрес и создать аккаунт.'],
    ACCOUNT_ACCESS: ['Доступ к аккаунту Viva Derma', 'Если вы запрашивали доступ, откройте страницу входа. При необходимости запросите сброс пароля.'],
    PASSWORD_CHANGED: ['Ваш пароль изменён', 'Пароль изменён, выполнен выход из всех сессий. Если вы этого не делали, свяжитесь с клиникой.'],
  } as const
  const [subject, body] = (action.language === 'ru' ? russian : english)[action.kind]
  const paths = { VERIFY: '/verify-email', RESET: '/reset-password', INVITE: '/accept-invitation', REGISTER: '/complete-registration' }
  const link = linkless(action.kind) ? (action.kind === 'ACCOUNT_ACCESS' ? '\n\n' + env.ACCOUNT_EMAIL_ORIGIN + '/login' : '') : '\n\n' + env.ACCOUNT_EMAIL_ORIGIN + paths[action.kind as keyof typeof paths] +
    '#token=' + deriveAccountToken(action.id, action.kind, action.email)
  return { to: action.email, subject: 'Viva Derma — ' + subject, text: body + link + '\n\nViva Derma' }
}

export async function enqueueAppointmentNotice(tx: Prisma.TransactionClient, appointmentId: string) {
  if (env.APPOINTMENT_EMAIL_APPROVED !== 'true' || accountEmailMode() !== 'resend') return
  const record = await tx.appointment.findUnique({ where: { id: appointmentId },
    select: { patientProfile: { select: { id: true, retiredAt: true, user: { select: {
      id: true, email: true, role: true, emailVerifiedAt: true,
    } } } } } })
  const patient = record?.patientProfile
  const user = patient?.user
  if (patient && !patient.retiredAt && user?.role === 'PATIENT' && user.emailVerifiedAt) {
    await enqueueAccountEmail(tx, { kind: 'APPOINTMENT_NOTICE', userId: user.id, patientId: patient.id, email: user.email })
  }
}

const clinicInbox = 'vivadermanyc@gmail.com'
const enabled = () => hostedBooking && env.APPOINTMENT_EMAIL_APPROVED === 'true' && accountEmailMode() === 'resend'
const adminMarker = (id: string) => digestAction('booking-admin:' + id)
const reminderMarker = (slot: { id: string; startsAt: Date }) =>
  digestAction('booking-reminder:' + slot.id + ':' + slot.startsAt.toISOString())

// Insert alongside the new request, never on later status changes.
export async function enqueueAdminRequest(tx: Prisma.TransactionClient) {
  if (!enabled()) return
  const id = randomUUID()
  await tx.accountAction.create({ data: {
    id, kind: 'APPOINTMENT_NOTICE', email: clinicInbox, digest: adminMarker(id),
    expiresAt: new Date(Date.now() + 30 * 60000), delivery: { create: {} },
  } })
}

// The existing unique digest is an event key for these linkless notices.
// Scan by indexed UTC start time, including existing bookings and a short retry window.
function dueSlots(now: number) {
  const target = now + 24 * 3600000
  return { status: 'CONFIRMED' as const, startsAt: { gt: new Date(target - 30 * 60000), lte: new Date(target) } }
}

async function queueReminders() {
  const slots = await prisma.appointment.findMany({
    where: { ...dueSlots(Date.now()), patientProfileId: { not: null } },
    select: { id: true, startsAt: true, patientProfile: { select: {
      id: true, retiredAt: true, user: { select: { id: true, email: true, emailVerifiedAt: true, role: true } },
    } } },
  })
  for (const slot of slots) {
    const patient = slot.patientProfile
    const user = patient?.user
    if (!patient || patient.retiredAt || user?.role !== 'PATIENT' || !user.emailVerifiedAt) continue
    const digest = reminderMarker(slot)
    if (await prisma.accountAction.findUnique({ where: { digest }, select: { id: true } })) continue
    await prisma.$transaction(async tx => {
      const id = randomUUID()
      const result = await tx.accountAction.createMany({ skipDuplicates: true, data: [{
        id, kind: 'APPOINTMENT_NOTICE', digest, userId: user.id, patientId: patient.id, email: user.email,
        expiresAt: new Date(+slot.startsAt - 24 * 3600000 + 30 * 60000),
      }] })
      if (result.count) await tx.accountEmailJob.create({ data: { actionId: id } })
    })
  }
}

function isAdminAlert(action: AccountAction) {
  return enabled() && action.kind === 'APPOINTMENT_NOTICE' && action.email === clinicInbox &&
    !action.patientId && !action.userId && action.digest === adminMarker(action.id)
}

async function currentReminder(action: AccountAction) {
  if (!enabled() || !action.patientId) return false
  const slots = await prisma.appointment.findMany({
    where: { ...dueSlots(Date.now()), patientProfileId: action.patientId },
    select: { id: true, startsAt: true },
  })
  return slots.some(slot => reminderMarker(slot) === action.digest)
}

function deliveryMessage(action: AccountAction) {
  if (action.kind !== 'APPOINTMENT_NOTICE' || !action.digest) return accountEmailTemplate(action)
  const admin = isAdminAlert(action)
  return {
    to: action.email,
    subject: admin ? 'Viva Derma — New appointment request' : 'Viva Derma — Appointment reminder',
    text: (admin ? 'Sign in to review a new appointment request.' :
      'Your confirmed appointment is in about 24 hours. Sign in to review the details.') +
      '\n\n' + env.ACCOUNT_EMAIL_ORIGIN + '/login',
  }
}

type EmailSender = (id: string, message: ReturnType<typeof accountEmailTemplate>) => Promise<Response>
async function resend(id: string, message: ReturnType<typeof accountEmailTemplate>) {
  await chargeAttempt('resend', env.RESEND_DAILY_LIMIT)
  return sendResendEmail(env.ACCOUNT_RESEND_API_KEY!, 'account-email/' + id,
    { ...message, ...(hostedBooking ? { reply_to: clinicInbox } : {}), from: env.ACCOUNT_EMAIL_FROM!, to: [message.to] })
}

export async function processAccountEmails(limit = 10, sender?: EmailSender) {
  const mode = accountEmailMode()
  if (mode === 'disabled') return
  if (enabled()) await queueReminders()
  let failures = 0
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
    const admin = action && isAdminAlert(action)
    const forbidden = hostedBooking && action && !admin && (
      action.kind === 'INVITE' ? !hostedCare || !action.patientId || !!action.userId ||
        !await prisma.patientProfile.count({ where: {
          id: action.patientId, retiredAt: null, OR: [
            { userId: null, email: { equals: action.email, mode: 'insensitive' } },
            { user: { role: 'PATIENT', email: action.email } },
          ],
        } }) :
      (action.kind !== 'REGISTER' && action.kind !== 'PASSWORD_CHANGED' &&
        (!action.userId || !await prisma.user.count({ where: { id: action.userId, role: 'PATIENT', email: action.email } }))))
    if (!action || forbidden || action.state !== 'PENDING' || action.expiresAt <= new Date() ||
      (action.kind === 'APPOINTMENT_NOTICE' && !admin && (mode !== 'resend' || env.APPOINTMENT_EMAIL_APPROVED !== 'true' ||
        !action.userId || !action.patientId || !await prisma.patientProfile.count({ where: {
          id: action.patientId, retiredAt: null, userId: action.userId, user: { email: action.email, role: 'PATIENT', emailVerifiedAt: { not: null } },
        } }))) ||
      (action.kind === 'APPOINTMENT_NOTICE' && !admin && action.digest && !await currentReminder(action)) ||
      (!linkless(action.kind) && !currentAccountDigest(action))) {
      await prisma.accountEmailJob.updateMany({ where, data: { status: 'CANCELLED', leaseId: null } })
      continue
    }
    if (job.attempts > 1 && +action.createdAt < Date.now() - 23 * 3600000) {
      failures++
      await prisma.accountEmailJob.updateMany({ where, data: { status: 'FAILED', leaseId: null } })
      continue
    }
    let status: 'SENT' | 'FAILED' | 'PENDING'
    try {
      const response = await send(action.id, deliveryMessage(action))
      status = response.ok ? 'SENT' : response.status === 429 || response.status === 409 || response.status >= 500 ? 'PENDING' : 'FAILED'
      await response.body?.cancel()
    } catch { status = 'PENDING' }
    if (status !== 'SENT') {
      failures++
      diagnostic('provider', 'ACCOUNT_EMAIL_FAILED', status === 'FAILED' || job.attempts >= 5 ? 'error' : 'warn',
        { channel: 'email', attempt: job.attempts })
    }
    await prisma.accountEmailJob.updateMany({ where, data: {
      status: status === 'PENDING' && job.attempts >= 5 ? 'FAILED' : status, leaseId: null,
      dueAt: new Date(Date.now() + 60000 * 2 ** (job.attempts - 1)),
    } })
  }
  const expired = await prisma.accountEmailJob.updateMany({ where: { status: 'PROCESSING', attempts: { gte: 5 }, dueAt: { lte: new Date() } },
    data: { status: 'FAILED', leaseId: null } })
  return { failures: failures + expired.count }
}
