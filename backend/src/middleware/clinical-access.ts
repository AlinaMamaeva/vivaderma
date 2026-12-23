import type { RequestHandler } from 'express'
import { prisma } from '../config/database.js'
import { HttpError } from './errors.js'

export const requireClinicalAccess: RequestHandler = async (_req, res, next) => {
  const { id, emailVerifiedAt } = res.locals.user
  if (!emailVerifiedAt) throw new HttpError(403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email in Account Security before opening private records.')
  const profile = await verifiedProfile(id)
  if (!profile) throw new HttpError(403, 'IDENTITY_VERIFICATION_REQUIRED', 'The clinic must verify your identity before opening private records.')
  next()
}

export function verifiedProfile(id: string) {
  return prisma.patientProfile.findFirst({ where: {
    userId: id, messagingVerification: { linkedUserId: id, verifiedAt: { not: null } },
  }, select: { id: true } })
}
