import { diagnostic } from '../logging.js'
import { randomUUID } from 'node:crypto'
import { notifyPatient } from './in-app-notifications.js'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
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
  const storageKey = randomUUID() + '.webp'
  await patientPhotoStorage.put(storageKey, clean)
  try {
    await prisma.$transaction(async (tx) => {
      await tx.patientPhoto.create({
        data: {
          ...data, id, patientProfileId, adminId, storageKey, photoDate: new Date(data.photoDate + 'T00:00:00.000Z'),
        },
        select: { id: true },
      })
      await tx.adminStatusChange.create({
        data: { resource: 'PATIENT_PHOTO', recordId: id, adminId, previousStatus: 'NONE', nextStatus: 'DRAFT' },
        select: { id: true },
      })
    })
  } catch (error) {
    // Keep the file if the outcome of the database commit cannot be established.
    try {
      const stored = await prisma.patientPhoto.findUnique({ where: { id }, select: { id: true } })
      if (!stored) await patientPhotoStorage.remove(storageKey)
    } catch {
      diagnostic('storage', 'PATIENT_UPLOAD_FAILED', 'warn')
    }
    throw error
  }
  return { id }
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

export async function storedBytes(photo: { storageKey: string } | null) {
  if (!photo) throw missing()
  try {
    return await patientPhotoStorage.get(photo.storageKey)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw missing()
    throw error
  }
}

export async function adminPhotoContent(patientProfileId: string, id: string) {
  return storedBytes(await prisma.patientPhoto.findFirst({
    where: { id, patientProfileId }, select: { storageKey: true },
  }))
}

export async function patientPhotoContent(userId: string, id: string) {
  return storedBytes(await prisma.patientPhoto.findFirst({
    where: { id, status: 'PUBLISHED', patient: { userId } }, select: { storageKey: true },
  }))
}
