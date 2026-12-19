import { sessionFromToken } from './auth.js'
import { permits } from '../middleware/staff.js'
import { clinicalKey, sameUpload } from '../storage/private.js'
import { randomUUID } from 'node:crypto'
import { notifyPatient } from './in-app-notifications.js'
import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { types } from 'node:util'
import { HttpError } from '../middleware/errors.js'
import type { PhotoInput } from '../schemas/photos.js'
import { patientPhotoStorage } from '../storage/patient-photos.js'
import { sanitizePhoto } from './photo-image.js'

const photoFields = {
  id: true, photoDate: true, type: true, angle: true, description: true,
  status: true, createdAt: true, publishedAt: true,
  visit: { select: { visitDate: true, status: true } },
  submission: { select: { id: true } },
} as const
const orderBy = [{ photoDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] as const

function missing() {
  return new HttpError(404, 'PHOTO_NOT_FOUND', 'Photo not found.')
}

export async function listAdminPhotos(patientProfileId: string) {
  const [patient, photos, visits] = await prisma.$transaction([
    prisma.patientProfile.findUnique({ where: { id: patientProfileId }, select: { id: true } }),
    prisma.patientPhoto.findMany({ where: { patientProfileId }, select: photoFields, orderBy: [...orderBy] }),
    prisma.visitRecord.findMany({
      where: { patientProfileId }, select: { id: true, visitDate: true, status: true }, orderBy: { visitDate: 'desc' },
    }),
  ])
  if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient profile not found.')
  return { items: photos.map(({ visit, submission, ...photo }) => ({ ...photo, source: submission ? 'PATIENT' : 'CLINIC', visitDate: visit?.visitDate ?? null })), visits }
}

export async function listPatientPhotos(userId: string) {
  const photos = await prisma.patientPhoto.findMany({
    where: { patient: { userId }, status: 'PUBLISHED' },
    orderBy: [...orderBy],
    select: photoFields,
  })
  return photos.map(({ visit, submission, ...photo }) => ({
    ...photo, source: submission ? 'PATIENT' : 'CLINIC', visitDate: visit?.status === 'PUBLISHED' ? visit.visitDate : null,
  }))
}

export async function uploadPhoto(patientProfileId: string, adminId: string, data: PhotoInput, bytes: Buffer) {
  const patient = await prisma.patientProfile.findUnique({ where: { id: patientProfileId }, select: { id: true } })
  if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient profile not found.')
  if (data.visitRecordId) {
    const visit = await prisma.visitRecord.findFirst({
      where: { id: data.visitRecordId, patientProfileId }, select: { id: true },
    })
    if (!visit) throw new HttpError(400, 'INVALID_VISIT', 'Choose a visit belonging to this patient.')
  }
  const clean = await sanitizePhoto(bytes)
  const id = randomUUID()
  const storageKey = clinicalKey(clean, bytes)
  // Publish last. Never unlink a final object on an ambiguous commit.
  return prisma.$transaction(async (tx) => {
    // Serialize exact retries on this patient. Different dates, views or visits remain distinct.
    await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${patientProfileId}::uuid FOR UPDATE`
    const photoDate = new Date(data.photoDate + 'T00:00:00.000Z')
    const prior = await tx.patientPhoto.findMany({
      where: { patientProfileId, adminId, photoDate, angle: data.angle, type: data.type,
        visitRecordId: data.visitRecordId ?? null, description: data.description ?? null, submission: null },
      select: { id: true, storageKey: true },
    })
    const duplicate = prior.find(row => sameUpload(row.storageKey, clean, bytes))
    if (duplicate) {
      await patientPhotoStorage.get(duplicate.storageKey)
      return { id: duplicate.id }
    }
    await tx.patientPhoto.create({
      data: {
        ...data, id, patientProfileId, adminId, storageKey, photoDate,
      },
      select: { id: true },
    })
    await tx.adminStatusChange.create({
      data: { resource: 'PATIENT_PHOTO', recordId: id, adminId, previousStatus: 'NONE', nextStatus: 'DRAFT' },
      select: { id: true },
    })
    await patientPhotoStorage.put(storageKey, clean)
    return { id }
  })
}

export async function publishPhoto(patientProfileId: string, adminId: string, id: string) {
  await prisma.$transaction((tx) => publishPhotoDraft(tx, patientProfileId, adminId, id))
}

export async function publishPhotoDraft(tx: Prisma.TransactionClient, patientProfileId: string, adminId: string, id: string) {
  const updated = await tx.patientPhoto.updateMany({
    where: { id, patientProfileId, status: 'DRAFT' },
    data: { status: 'PUBLISHED', publishedAt: new Date() },
  })
  if (!updated.count) {
    const photo = await tx.patientPhoto.findFirst({ where: { id, patientProfileId }, select: { id: true } })
    if (!photo) throw missing()
    throw new HttpError(409, 'PHOTO_ALREADY_PUBLISHED', 'Only draft photos can be published.')
  }

  await tx.adminStatusChange.create({
    data: { resource: 'PATIENT_PHOTO', recordId: id, adminId, previousStatus: 'DRAFT', nextStatus: 'PUBLISHED' },
    select: { id: true },
  })
  await notifyPatient(tx, patientProfileId, { type: 'PRIVATE_PHOTO_PUBLISHED', eventKey: 'photo-published:' + id, resourceId: id })
}

export async function storedBytes(photo: { storageKey: string; imageHash?: string; submission?: { imageHash: string } | null } | null) {
  if (!photo) throw missing()
  try {
    const bytes = await patientPhotoStorage.get(photo.storageKey, photo.imageHash ?? photo.submission?.imageHash)
    return { bytes, key: photo.storageKey }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw missing()
    throw error
  }
}

// Prisma 7.10.1 passes pg's client-side read deadline through as a plain
// Error with the exact driver message and Prisma client's own version field.
// Translate only that observed shape at these read-only reference lookups.
// No generic database error, storage error, or audit write is reclassified.
export async function readPhotoReference<T>(query: () => Promise<T>): Promise<T> {
  try { return await query() }
  catch (error) {
    if (error && typeof error === 'object' && !types.isProxy(error) && Object.getPrototypeOf(error) === Error.prototype &&
      Object.getOwnPropertyDescriptor(error, 'message')?.value === 'Query read timeout' &&
      Object.getOwnPropertyDescriptor(error, 'clientVersion')?.value === Prisma.prismaVersion.client) {
      throw new HttpError(503, 'PHOTO_REFERENCE_UNAVAILABLE', 'The photograph is temporarily unavailable. Please try again later.')
    }
    throw error
  }
}

export async function adminPhotoContent(patientProfileId: string, id: string) {
  return storedBytes(await readPhotoReference(() => prisma.patientPhoto.findFirst({
    where: { id, patientProfileId }, select: { storageKey: true, submission: { select: { imageHash: true } } },
  })))
}

export async function patientPhotoContent(userId: string, id: string) {
  return storedBytes(await readPhotoReference(() => prisma.patientPhoto.findFirst({
    where: { id, status: 'PUBLISHED', patient: { userId } }, select: { storageKey: true, submission: { select: { imageHash: true } } },
  })))
}

// Recheck the original session and the exact record-to-object binding after file I/O.
// No lock spans the network response. Revocation cannot recall a response already admitted.
export async function confirmDelivery(token: string | undefined, id: string, key: string,
  submission: boolean, patientProfileId?: string) {
  const session = await sessionFromToken(token)
  if (!session) throw new HttpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.')
  const { user } = session
  const staff = patientProfileId !== undefined
  if (staff ? user.role !== 'ADMIN' || !('staffRole' in user) || !user.staffRole || !permits(user.staffRole, 'care')
    : user.role !== 'PATIENT' || !user.emailVerifiedAt) throw missing()
  const patient = staff ? { id: patientProfileId } : {
    userId: user.id, retiredAt: null, messagingVerification: { linkedUserId: user.id, verifiedAt: { not: null } },
  }
  const where = { id, storageKey: key, patient }
  const ok = await readPhotoReference(() => submission
    ? prisma.patientPhotoSubmission.count({ where: { ...where, submittedById: staff ? undefined : user.id } })
    : prisma.patientPhoto.count({ where: { ...where, status: staff ? undefined : 'PUBLISHED' } }))
  if (!ok) throw missing()
}
