import { prisma } from '../config/database.js'
import type { Prisma, SmsCategory } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { smsMode, smsProvider, verificationError } from './sms-provider.js'

export function lockSmsPhone(tx: Prisma.TransactionClient, phone: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'sms:' + phone}, 0))`
}

async function logConsent(tx: Prisma.TransactionClient, userId: string, action: string, source: string, categories: SmsCategory[]) {
  await tx.smsConsentEvent.create({ data: { userId, action, source, categories } })
}

async function withdraw(tx: Prisma.TransactionClient, userId: string, source: string) {
  await tx.smsPreference.updateMany({ where: { userId }, data: { consentAt: null } })
  await tx.smsJob.updateMany({ where: { userId, status: 'PENDING' }, data: { status: 'CANCELLED', failure: 'CONSENT_WITHDRAWN' } })
  await logConsent(tx, userId, 'WITHDRAW', source, [])
}

export async function suppressPhone(tx: Prisma.TransactionClient, phone: string) {
  await tx.smsSuppression.upsert({ where: { phone }, create: { phone, optedOut: true }, update: { optedOut: true } })
  const preferences = await tx.smsPreference.findMany({ where: { phone, consentAt: { not: null } }, select: { userId: true } })
  for (const { userId } of preferences) await withdraw(tx, userId, 'PROVIDER')
}

export async function inboundSms(sid: string, phone: string, action: 'STOP' | 'START' | 'HELP') {
  await prisma.$transaction(async (tx) => {
    await lockSmsPhone(tx, phone)
    const event = await tx.smsInboundEvent.createMany({ data: [{ sid }], skipDuplicates: true })
    if (!event.count) return
    if (action === 'STOP') await suppressPhone(tx, phone)
    if (action === 'START') {
      const reopened = await tx.smsSuppression.updateMany({ where: { phone, optedOut: true }, data: { optedOut: false } })
      if (reopened.count) {
        const preferences = await tx.smsPreference.findMany({ where: { phone }, select: { userId: true } })
        for (const { userId } of preferences) await logConsent(tx, userId, 'CARRIER_START', 'PROVIDER', [])
      }
      // A provider START only removes transport suppression. Portal consent remains withdrawn.
    }
  })
}

export async function smsPreferences(userId: string) {
  const preference = await prisma.smsPreference.findUnique({ where: { userId } })
  const suppression = preference && await prisma.smsSuppression.findUnique({ where: { phone: preference.phone } })
  return {
    phone: preference?.phone ?? '', verified: !!preference?.verifiedAt && preference.verifiedMode === smsMode(),
    optedIn: !!preference?.consentAt && !suppression?.optedOut, optedOutByCarrier: !!suppression?.optedOut,
    consentAt: preference?.consentAt ?? null, consentSource: preference?.consentAt ? 'PATIENT_PORTAL' : null, categories: preference?.categories ?? [],
    language: preference?.language ?? 'en', provider: smsMode(),
  }
}

export async function updateSmsPreferences(userId: string, input: { phone: string; optIn: boolean; categories: SmsCategory[]; language: string }) {
  await prisma.$transaction(async (tx) => {
    const original = await tx.smsPreference.findUnique({ where: { userId }, select: { phone: true } })
    const phones = [...new Set([input.phone, ...(original ? [original.phone] : [])])].sort()
    for (const phone of phones) await lockSmsPhone(tx, phone)
    await tx.$queryRaw`SELECT user_id FROM sms_preferences WHERE user_id = ${userId}::uuid FOR UPDATE`
    const previous = await tx.smsPreference.findUnique({ where: { userId } })
    if (previous?.phone !== original?.phone) throw new HttpError(409, 'SMS_CHANGED', 'Refresh your SMS preferences and try again.')
    const samePhone = previous?.phone === input.phone
    const suppressed = await tx.smsSuppression.findUnique({ where: { phone: input.phone } })
    if (input.optIn && (!samePhone || !previous?.verifiedAt || previous.verifiedMode !== smsMode() || suppressed?.optedOut)) {
      throw new HttpError(409, 'SMS_INELIGIBLE', 'Verify the number and resolve any carrier opt-out before opting in.')
    }
    const data = { phone: input.phone, categories: input.categories, language: input.language,
      consentAt: input.optIn ? previous?.consentAt ?? new Date() : null }
    await tx.smsPreference.upsert({ where: { userId }, create: { userId, ...data }, update: {
      ...data, ...(!samePhone && { verifiedAt: null, verifiedMode: null, verifiedPhone: null,
        challengeAt: null, verificationApprovedAt: null, verificationAttempts: 0 }),
    } })
    if (previous?.consentAt && !input.optIn) {
      await withdraw(tx, userId, 'PATIENT_PORTAL')
    } else if (input.optIn) {
      await logConsent(tx, userId, previous?.consentAt ? 'PREFERENCES' : 'OPT_IN', 'PATIENT_PORTAL', input.categories)
    }
  })
  return smsPreferences(userId)
}

export async function startPhoneVerification(userId: string) {
  const provider = smsProvider()
  const previous = await prisma.smsPreference.findUnique({ where: { userId } })
  if (!previous) throw new HttpError(409, 'SMS_PHONE_REQUIRED', 'Save your phone number first.')
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await lockSmsPhone(tx, previous.phone)
    if ((await tx.smsSuppression.findUnique({ where: { phone: previous.phone } }))?.optedOut) {
      throw new HttpError(409, 'SMS_CARRIER_OPT_OUT', 'Resolve the carrier opt-out before requesting an SMS code.')
    }
    const throttle = await tx.smsVerificationThrottle.findUnique({ where: { phone: previous.phone } })
    const newWindow = !throttle || +throttle.windowFrom < +now - 15 * 60_000
    if (!newWindow && throttle.requests >= 3) throw new HttpError(429, 'SMS_VERIFY_LIMIT', 'Wait before requesting another code.')
    const result = await tx.smsPreference.updateMany({
      where: { userId, phone: previous.phone, OR: [{ challengeAt: null }, { challengeAt: { lt: new Date(+now - 60_000) } }] },
      data: { challengeAt: now, verificationAttempts: 0, verificationApprovedAt: null },
    })
    if (!result.count) throw new HttpError(429, 'SMS_VERIFY_LIMIT', 'Wait a minute before requesting another code.')
    await tx.smsVerificationThrottle.upsert({ where: { phone: previous.phone },
      create: { phone: previous.phone, windowFrom: now, requests: 1 },
      update: newWindow ? { windowFrom: now, requests: 1 } : { requests: { increment: 1 } },
    })
  })
  try { await provider.start(previous.phone) } catch (error) { verificationError(error) }
}

export async function checkPhoneVerification(userId: string, code: string) {
  const provider = smsProvider()
  const mode = smsMode()
  const previous = await prisma.smsPreference.findUnique({ where: { userId } })
  const challengeAt = previous?.challengeAt
  if (!previous || !challengeAt || +challengeAt < Date.now() - 10 * 60_000) throw new HttpError(409, 'SMS_VERIFY_EXPIRED', 'Request a new code.')
  const where = { userId, phone: previous.phone, challengeAt, verificationApprovedAt: null }
  const result = await prisma.smsPreference.updateMany({ where: { ...where, verificationAttempts: { lt: 5 } }, data: { verificationAttempts: { increment: 1 } } })
  if (!result.count) throw new HttpError(429, 'SMS_VERIFY_LIMIT', 'Request a new code.')
  const approved = await provider.check(previous.phone, code).catch(verificationError)
  if (!approved) throw new HttpError(400, 'SMS_CODE_INVALID', 'That code could not be verified.')
  await prisma.$transaction(async (tx) => {
    await lockSmsPhone(tx, previous.phone)
    const duplicate = await tx.smsPreference.findFirst({ where: { verifiedPhone: previous.phone, userId: { not: userId } } })
    if (duplicate) throw new HttpError(409, 'SMS_PHONE_UNAVAILABLE', 'This number cannot be verified on this account.')
    const updated = await tx.smsPreference.updateMany({ where, data: {
      verifiedAt: new Date(), verifiedMode: mode, verifiedPhone: previous.phone, verificationApprovedAt: new Date(),
      ...(previous.verifiedMode && previous.verifiedMode !== mode && { consentAt: null }),
    } })
    if (!updated.count) throw new HttpError(409, 'SMS_CHANGED', 'This verification is no longer current.')
    if (previous.consentAt && previous.verifiedMode !== mode) await withdraw(tx, userId, 'PROVIDER_CHANGED')
  })
  return smsPreferences(userId)
}
