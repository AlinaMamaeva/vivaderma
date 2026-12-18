import { diagnostic } from '../logging.js'
import { randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { CategoryInput, TreatmentFilters, TreatmentInput } from '../schemas/catalog.js'
import { treatmentImageStorage } from '../storage/patient-photos.js'
import { sanitizePhoto } from './photo-image.js'

const catalogFields = {
  id: true, name: true, duration: true, priceCents: true, summary: true, details: true,
  preparation: true, aftercare: true, imageKey: true, displayOrder: true,
  category: { select: { id: true, name: true, acneProgram: true } },
} as const
const orderBy = [{ displayOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }] as const

export async function listPublishedTreatments(program?: 'all' | 'acne') {
  const rows = await prisma.treatment.findMany({
    where: { isActive: true, ...(program === 'acne' ? { category: { acneProgram: true } } : {}) },
    select: catalogFields, orderBy: [...orderBy],
  })
  return rows.map(({ imageKey, ...row }) => ({ ...row, hasImage: Boolean(imageKey) }))
}

export async function listAdminTreatments(filters: TreatmentFilters) {
  const rows = await prisma.treatment.findMany({
    where: {
      name: filters.search ? { contains: filters.search, mode: 'insensitive' } : undefined,
      categoryId: filters.categoryId,
      isActive: filters.status ? filters.status === 'active' : undefined,
    },
    select: { ...catalogFields, categoryId: true, isActive: true }, orderBy: [...orderBy],
  })
  return rows.map(({ imageKey, ...row }) => ({ ...row, hasImage: Boolean(imageKey) }))
}

export function listCategories() {
  return prisma.treatmentCategory.findMany({ orderBy: { name: 'asc' } })
}

function missingTreatment() {
  return new HttpError(404, 'TREATMENT_UNAVAILABLE', 'This treatment is unavailable.')
}

function known(error: unknown, code: string) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
}

export async function saveCategory(input: CategoryInput, adminId: string, id?: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const category = id
        ? await tx.treatmentCategory.update({ where: { id }, data: input })
        : await tx.treatmentCategory.create({ data: input })
      await tx.adminStatusChange.create({
        data: { resource: 'TREATMENT_CATEGORY', recordId: category.id, adminId,
          previousStatus: id ? 'EXISTING' : 'NONE', nextStatus: id ? 'UPDATED' : 'CREATED', changedFields: Object.keys(input) },
      })
      return category
    })
  } catch (error) {
    if (known(error, 'P2002')) throw new HttpError(409, 'CATEGORY_EXISTS', 'A category already uses this name.')
    if (known(error, 'P2025')) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found.')
    throw error
  }
}

export async function saveTreatment(input: TreatmentInput, adminId: string, id?: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const previous = id ? await tx.treatment.findUnique({ where: { id }, select: { isActive: true } }) : null
      if (id && !previous) throw missingTreatment()
      const selection = { id: true, auditId: true, isActive: true } as const
      const treatment = id
        ? await tx.treatment.update({ where: { id }, data: input, select: selection })
        : await tx.treatment.create({ data: { id: randomUUID(), ...input }, select: selection })
      await tx.adminStatusChange.create({
        data: { resource: 'TREATMENT', recordId: treatment.auditId, adminId,
          previousStatus: previous ? (previous.isActive ? 'ACTIVE' : 'INACTIVE') : 'NONE',
          nextStatus: treatment.isActive ? 'ACTIVE' : 'INACTIVE', changedFields: Object.keys(input) },
      })
      return { id: treatment.id }
    })
  } catch (error) {
    if (known(error, 'P2003')) throw new HttpError(400, 'CATEGORY_NOT_FOUND', 'Select an existing category.')
    throw error
  }
}

export async function replaceTreatmentImage(id: string, bytes: Buffer, adminId: string) {
  const image = await sanitizePhoto(bytes)
  const imageKey = randomUUID() + '.webp'
  await treatmentImageStorage.put(imageKey, image)
  let previous: string | null
  try {
    previous = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM treatments WHERE id = ${id} FOR UPDATE`
      const treatment = await tx.treatment.findUnique({ where: { id }, select: { imageKey: true, auditId: true } })
      if (!treatment) throw missingTreatment()
      await tx.treatment.update({ where: { id }, data: { imageKey } })
      await tx.adminStatusChange.create({
        data: { resource: 'TREATMENT', recordId: treatment.auditId, adminId,
          previousStatus: treatment.imageKey ? 'IMAGE' : 'NONE', nextStatus: 'IMAGE', changedFields: ['image'] },
      })
      return treatment.imageKey
    })
  } catch (error) {
    // A failed commit may still have become visible; don't remove a referenced image.
    try {
      const referenced = await prisma.treatment.findUnique({ where: { imageKey }, select: { id: true } })
      if (!referenced) await treatmentImageStorage.remove(imageKey)
    } catch {
      diagnostic('storage', 'TREATMENT_UPLOAD_FAILED', 'warn')
    }
    throw error
  }
  if (previous) await treatmentImageStorage.remove(previous).catch(() => diagnostic('storage', 'TREATMENT_CLEANUP_FAILED', 'warn'))
}

export async function readTreatmentImage(id: string, admin: boolean) {
  const treatment = await prisma.treatment.findFirst({
    where: { id, ...(admin ? {} : { isActive: true }) }, select: { imageKey: true },
  })
  if (!treatment?.imageKey) throw new HttpError(404, 'IMAGE_NOT_FOUND', 'Treatment image not found.')
  try {
    return await treatmentImageStorage.get(treatment.imageKey)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new HttpError(404, 'IMAGE_NOT_FOUND', 'Treatment image not found.')
    }
    throw error
  }
}
