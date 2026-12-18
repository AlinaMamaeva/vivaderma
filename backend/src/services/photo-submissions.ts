import { diagnostic } from '../logging.js'
import { createHash, randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { PhotoSubmissionInput } from '../schemas/photos.js'
import { patientPhotoStorage } from '../storage/patient-photos.js'
import { enqueueNotifications } from './in-app-notifications.js'
import { publishPhotoDraft, storedBytes } from './patient-photos.js'
import { sanitizePhoto } from './photo-image.js'

const fields = {
  id: true, angle: true, comments: true, createdAt: true, reviewedAt: true, timelinePhotoId: true,
} as const

function verifiedProfile(userId: string): Prisma.PatientProfileWhereInput {
  return {
    userId, retiredAt: null, user: { role: 'PATIENT', emailVerifiedAt: { not: null } },
    messagingVerification: { linkedUserId: userId, verifiedAt: { not: null } },
  }
}

function missing() {
  return new HttpError(404, 'PHOTO_SUBMISSION_NOT_FOUND', 'Photo submission not found.')
}

function toView({ timelinePhotoId, reviewedAt, ...submission }: Prisma.PatientPhotoSubmissionGetPayload<{ select: typeof fields }>) {
  return { ...submission, timelinePhotoId, status: timelinePhotoId ? 'ADDED_TO_TIMELINE' : reviewedAt ? 'REVIEWED' : 'PENDING_REVIEW' }
}

function owner(userId: string) {
  return { submittedById: userId, patient: verifiedProfile(userId) }
}

export async function listOwnPhotoSubmissions(userId: string) {
  const photos = await prisma.patientPhotoSubmission.findMany({
    where: owner(userId), select: fields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return photos.map(toView)
}

export async function listAdminPhotoSubmissions(patientProfileId: string) {
  const photos = await prisma.patientPhotoSubmission.findMany({
    where: { patientProfileId }, select: fields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return photos.map(toView)
}

export async function submitPhoto(userId: string, data: PhotoSubmissionInput, bytes: Buffer) {
  const clean = await sanitizePhoto(bytes)
  const imageHash = createHash('sha256').update(clean).digest('hex')
  const id = randomUUID()
  const storageKey = id + '.webp'
  await patientPhotoStorage.put(storageKey, clean)
  try {
    const result = await prisma.$transaction(async (tx) => {
      const patient = await tx.patientProfile.findFirst({ where: verifiedProfile(userId), select: { id: true } })
      if (!patient) throw new HttpError(403, 'IDENTITY_VERIFICATION_REQUIRED', 'Verify your email and confirm your identity with the clinic before submitting photos.')
      const identity = { patientProfileId: patient.id, submittedById: userId, imageHash }
      const inserted = await tx.patientPhotoSubmission.createMany({
        data: { ...identity, ...data, id, storageKey }, skipDuplicates: true,
      })
      if (!inserted.count) {
        const existing = await tx.patientPhotoSubmission.findUniqueOrThrow({
          where: { patientProfileId_submittedById_imageHash: identity }, select: { id: true },
        })
        return { id: existing.id, duplicate: true }
      }
      const admins = await tx.user.findMany({ where: { role: 'ADMIN', staff: { active: true, role: { in: ['OWNER', 'CLINICIAN'] } } }, select: { id: true } })
      await enqueueNotifications(tx, admins.map((admin) => admin.id), {
        type: 'PATIENT_PHOTO_SUBMITTED', eventKey: 'photo-submitted:' + id, resourceId: patient.id,
      })
      return { id, duplicate: false }
    })
    if (result.duplicate) await patientPhotoStorage.remove(storageKey)
    return result
  } catch (error) {
    // Preserve the image if a transaction committed before the connection failed.
    try {
      const stored = await prisma.patientPhotoSubmission.findUnique({ where: { id }, select: { id: true } })
      if (!stored) await patientPhotoStorage.remove(storageKey)
    } catch {
      diagnostic('storage', 'SUBMISSION_UPLOAD_FAILED', 'warn')
    }
    throw error
  }
}

export async function markPhotoReviewed(patientProfileId: string, adminId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const reviewed = await tx.patientPhotoSubmission.updateMany({
      where: { id, patientProfileId, reviewedAt: null }, data: { reviewedAt: new Date() },
    })
    if (reviewed.count) {
      await tx.adminStatusChange.create({
        data: { resource: 'PATIENT_PHOTO_SUBMISSION', recordId: id, adminId, previousStatus: 'PENDING_REVIEW', nextStatus: 'REVIEWED' },
      })
    } else if (!(await tx.patientPhotoSubmission.findFirst({ where: { id, patientProfileId }, select: { id: true } }))) {
      throw missing()
    }
  })
}

export async function addSubmissionToTimeline(patientProfileId: string, adminId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM patient_photo_submissions WHERE id = ${id}::uuid AND patient_profile_id = ${patientProfileId}::uuid FOR UPDATE`
    const submission = await tx.patientPhotoSubmission.findFirst({ where: { id, patientProfileId } })
    if (!submission) throw missing()
    if (submission.timelinePhotoId) return
    if (!submission.reviewedAt) throw new HttpError(409, 'PHOTO_REVIEW_REQUIRED', 'Review the submission before adding it to the timeline.')
    const patient = await tx.patientProfile.findFirst({
      where: { id: patientProfileId, ...verifiedProfile(submission.submittedById) }, select: { id: true },
    })
    if (!patient) throw new HttpError(409, 'PHOTO_OWNER_UNVERIFIED', 'The submitting patient’s account must be linked and verified.')
    const { id: photoId } = await tx.patientPhoto.create({
      data: {
        patientProfileId, adminId, storageKey: submission.storageKey, angle: submission.angle,
        photoDate: new Date(submission.createdAt.toISOString().slice(0, 10)), type: 'PROGRESS',
      },
      select: { id: true },
    })
    await tx.patientPhotoSubmission.update({ where: { id }, data: { timelinePhotoId: photoId } })
    await publishPhotoDraft(tx, patientProfileId, adminId, photoId)
    await tx.adminStatusChange.create({
      data: { resource: 'PATIENT_PHOTO_SUBMISSION', recordId: id, adminId, previousStatus: 'REVIEWED', nextStatus: 'ADDED_TO_TIMELINE' },
    })
  })
}

export function ownSubmissionContent(userId: string, id: string) {
  return prisma.patientPhotoSubmission.findFirst({
    where: { id, ...owner(userId) }, select: { storageKey: true },
  }).then(storedBytes)
}

export function adminSubmissionContent(patientProfileId: string, id: string) {
  return prisma.patientPhotoSubmission.findFirst({
    where: { id, patientProfileId }, select: { storageKey: true },
  }).then(storedBytes)
}
