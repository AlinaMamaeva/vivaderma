import { diagnostic } from '../logging.js'
import { randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import type { AdminShopFilters, ProductDraft, PublicShopFilters } from '../schemas/shop.js'
import { productImageStorage } from '../storage/patient-photos.js'
import { lockProduct, reservedStock, setStock } from './inventory.js'
import { sanitizePhoto } from './photo-image.js'

const imageFields = { id: true, updatedAt: true } as const
const imageOrder = [{ position: 'asc' }, { id: 'asc' }] as const
const category = { select: { id: true, name: true } } as const
const cardFields = {
  id: true, slug: true, name: true, brand: true, priceCents: true, comparisonCents: true, summary: true, featured: true,
  category, stock: true, images: { orderBy: [...imageOrder], select: imageFields, take: 1 },
} satisfies Prisma.ProductSelect
const displayOrder = [{ displayOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }] as const
export const stockFilters: Record<NonNullable<AdminShopFilters['stock']>, Prisma.ProductWhereInput> = {
  in: { stock: { gt: 0 } },
  low: { stock: { gt: 0, lte: prisma.product.fields.lowStockThreshold } },
  out: { stock: 0 },
}

function publicProduct<T extends { id: string; stock: number }>(row: T, reserved: ReadonlyMap<string, number>) {
  const { stock, ...fields } = row
  return { ...fields, inStock: stock > (reserved.get(row.id) ?? 0), currency: 'USD' as const }
}

function whereFilters({ search, categoryId }: Pick<PublicShopFilters, 'search' | 'categoryId'>, admin = false): Prisma.ProductWhereInput {
  return {
    categoryId,
    OR: search ? [
      { name: { contains: search, mode: 'insensitive' } },
      { brand: { contains: search, mode: 'insensitive' } },
      ...(admin ? [{ sku: { contains: search, mode: 'insensitive' as const } }] : []),
    ] : undefined,
  }
}

export async function listPublicProducts(filters: PublicShopFilters) {
  const { sort, page, limit } = filters
  const where = { ...whereFilters(filters), status: 'ACTIVE' } as const
  const orderBy: Prisma.ProductOrderByWithRelationInput[] = sort === 'newest' ? [{ createdAt: 'desc' }]
    : sort === 'price-asc' ? [{ priceCents: 'asc' }] : sort === 'price-desc' ? [{ priceCents: 'desc' }] : []
  const featured = !filters.categoryId && !filters.search && page === 1 && sort === 'display'
  const [items, total, featuredItems] = await prisma.$transaction([
    prisma.product.findMany({ where, select: cardFields, orderBy: [...orderBy, ...displayOrder], skip: (page - 1) * limit, take: limit }),
    prisma.product.count({ where }),
    prisma.product.findMany({ where: { status: 'ACTIVE', featured }, select: cardFields, orderBy: [...displayOrder], take: featured ? 4 : 0 }),
  ], { isolationLevel: 'RepeatableRead' })
  const reserved = await reservedStock(prisma, [...items, ...featuredItems].map(({ id }) => id))
  return { items: items.map((item) => publicProduct(item, reserved)), total, featured: featuredItems.map((item) => publicProduct(item, reserved)) }
}

function unavailable() {
  return new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.')
}

export async function readPublicProduct(slug: string) {
  return prisma.$transaction(async (tx) => {
    const item = await tx.product.findFirst({
      where: { slug, status: 'ACTIVE' },
      select: {
        ...cardFields, description: true, ingredients: true, usage: true, precautions: true, size: true,
        images: { orderBy: [...imageOrder], select: imageFields },
      },
    })
    if (!item) throw unavailable()
    const related = await tx.product.findMany({
      where: { status: 'ACTIVE', categoryId: item.category.id, slug: { not: slug } },
      select: cardFields, orderBy: [...displayOrder], take: 4,
    })
    const reserved = await reservedStock(tx, [item, ...related].map(({ id }) => id))
    return { product: publicProduct(item, reserved), related: related.map((item) => publicProduct(item, reserved)) }
  }, { isolationLevel: 'RepeatableRead' })
}

export async function listAdminProducts(filters: AdminShopFilters) {
  const { status, stock, page, limit } = filters
  const where = { ...whereFilters(filters, true), status, ...(stock && stockFilters[stock]) }
  const [items, total, all, active, low, out] = await prisma.$transaction([
    prisma.product.findMany({
      where, include: { category, images: { orderBy: [...imageOrder], select: imageFields } },
      orderBy: [...displayOrder], skip: (page - 1) * limit, take: limit,
    }),
    prisma.product.count({ where }), prisma.product.count(),
    prisma.product.count({ where: { status: 'ACTIVE' } }),
    prisma.product.count({ where: stockFilters.low }),
    prisma.product.count({ where: stockFilters.out }),
  ], { isolationLevel: 'RepeatableRead' })
  return { items, total, stats: { all, active, low, out } }
}

export async function readAdminProduct(id: string) {
  const product = await prisma.product.findUnique({
    where: { id }, include: { category, images: { orderBy: [...imageOrder], select: imageFields } },
  })
  if (!product) throw unavailable()
  return product
}

export function listProductCategories(publicOnly: boolean) {
  return prisma.productCategory.findMany({
    where: publicOnly ? { products: { some: { status: 'ACTIVE' } } } : undefined,
    ...category, orderBy: { name: 'asc' },
  })
}

function known(error: unknown, code: string) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
}

export async function saveProductCategory(name: string, adminId: string, id?: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const entry = id ? await tx.productCategory.update({ where: { id }, data: { name } })
        : await tx.productCategory.create({ data: { name } })
      await tx.adminStatusChange.create({ data: {
        resource: 'PRODUCT_CATEGORY', recordId: entry.id, adminId,
        previousStatus: id ? 'EXISTING' : 'NONE', nextStatus: id ? 'UPDATED' : 'CREATED', changedFields: ['name'],
      } })
      return { id: entry.id, name: entry.name }
    })
  } catch (error) {
    if (known(error, 'P2002')) throw new HttpError(409, 'CATEGORY_EXISTS', 'A category already uses this name.')
    if (known(error, 'P2025')) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found.')
    throw error
  }
}

function auditProduct(tx: Prisma.TransactionClient, id: string, adminId: string, previousStatus: string, nextStatus: string, changedFields: string[]) {
  return tx.adminStatusChange.create({ data: { resource: 'PRODUCT', recordId: id, adminId, previousStatus, nextStatus, changedFields } })
}

export async function saveProduct(data: ProductDraft, adminId: string, id?: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const previous = id ? await lockProduct(tx, id) : null
      const { stock, stockReason, expectedStockVersion, ...details } = data
      if (previous && expectedStockVersion !== undefined && previous.stockVersion !== expectedStockVersion) {
        throw new HttpError(409, 'STOCK_CHANGED', 'Stock changed since this editor opened. Reload the product before saving.')
      }
      if (previous && previous.stock !== stock && (expectedStockVersion === undefined || !stockReason)) {
        throw new HttpError(409, 'STOCK_REVIEW_REQUIRED', 'Reload stock and enter a reason for the adjustment.')
      }
      const item = id ? await tx.product.update({ where: { id }, data: details }) : await tx.product.create({ data: details })
      await setStock(tx, item, stock, stockReason ?? 'Opening stock', adminId)
      const fields: string[] = (Object.keys(details) as Array<keyof typeof details>).filter((key) => !previous || previous[key] !== details[key])
      if (stock !== (previous?.stock ?? 0)) fields.push('stock')
      if (fields.length) await auditProduct(tx, item.id, adminId, previous?.status ?? 'NONE', item.status, fields)
      return { id: item.id }
    })
  } catch (error) {
    if (known(error, 'P2002')) throw new HttpError(409, 'PRODUCT_EXISTS', 'That SKU or URL slug already belongs to a product.')
    if (known(error, 'P2003')) throw new HttpError(400, 'CATEGORY_NOT_FOUND', 'Select an existing category.')
    throw error
  }
}

export async function archiveProduct(id: string, adminId: string) {
  await prisma.$transaction(async (tx) => {
    const product = await lockProduct(tx, id)
    if (product.status === 'ARCHIVED') return
    await tx.product.update({ where: { id }, data: { status: 'ARCHIVED' } })
    await auditProduct(tx, id, adminId, product.status, 'ARCHIVED', ['status'])
  })
}

function deletionBlocked(reason: string) {
  return new HttpError(409, 'PRODUCT_DELETE_BLOCKED', reason)
}

export async function deleteProduct(id: string, adminId: string) {
  let images: { imageKey: string }[]
  try {
    images = await prisma.$transaction(async (tx) => {
      // Checkout and stock changes take the same product lock before creating references.
      const product = await lockProduct(tx, id)
      const where = { productId: id }
      if ((await reservedStock(tx, [id])).has(id)) {
        throw deletionBlocked('This product has an active stock reservation.')
      }
      // Payment and refund history belong to orders. Keep every order line, regardless of order status.
      if (await tx.orderItem.findFirst({ where, select: { orderId: true } })) {
        throw deletionBlocked('This product is linked to an order. Order and payment history must be kept.')
      }
      if (await tx.inventoryReservation.findFirst({ where, select: { orderId: true } })) {
        throw deletionBlocked('This product has reservation history that must be kept.')
      }
      if (await tx.inventoryMovement.findFirst({ where, select: { id: true } })) {
        throw deletionBlocked('This product has inventory movement history that must be kept.')
      }

      const images = await tx.productImage.findMany({ where, select: { imageKey: true } })
      await tx.productImage.deleteMany({ where })
      const removedCartLines = await tx.cartItem.deleteMany({ where })
      await tx.product.delete({ where: { id } })
      await auditProduct(tx, id, adminId, product.status, 'DELETED', [
        'product', ...(images.length ? ['images'] : []), ...(removedCartLines.count ? ['cartItems'] : []),
      ])
      return images
    })
  } catch (error) {
    if (known(error, 'P2003')) throw deletionBlocked('Other records still reference this product and must be kept.')
    throw error
  }
  await Promise.all(images.map(({ imageKey }) => discardFile(imageKey)))
}

function missingImage() {
  return new HttpError(404, 'PRODUCT_IMAGE_NOT_FOUND', 'Product image not found.')
}

async function discardFile(key: string) {
  try {
    await productImageStorage.remove(key)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) diagnostic('storage', 'PRODUCT_CLEANUP_FAILED', 'warn')
  }
}

export async function storeProductImage(productId: string, bytes: Buffer, adminId: string, imageId?: string) {
  const image = await sanitizePhoto(bytes)
  const imageKey = randomUUID() + '.webp'
  await productImageStorage.put(imageKey, image)
  let previous: string | undefined
  try {
    previous = await prisma.$transaction(async (tx) => {
      const product = await lockProduct(tx, productId)
      const images = await tx.productImage.findMany({ where: { productId }, orderBy: [...imageOrder] })
      const existing = imageId ? images.find(({ id }) => id === imageId) : undefined
      if (imageId && !existing) throw missingImage()
      if (existing) await tx.productImage.update({ where: { id: existing.id }, data: { imageKey } })
      else {
        if (images.length >= 12) throw new HttpError(409, 'IMAGE_LIMIT', 'A product can have up to 12 images.')
        await tx.productImage.create({ data: { productId, imageKey, position: images.length } })
      }
      await auditProduct(tx, productId, adminId, product.status, product.status, ['images'])
      return existing?.imageKey
    })
  } catch (error) {
    try {
      if (!(await prisma.productImage.findUnique({ where: { imageKey }, select: { id: true } }))) await discardFile(imageKey)
    } catch {
      diagnostic('storage', 'PRODUCT_UPLOAD_FAILED', 'warn')
    }
    throw error
  }
  if (previous) await discardFile(previous)
}

export async function reorderProductImages(productId: string, ids: string[], adminId: string) {
  await prisma.$transaction(async (tx) => {
    const product = await lockProduct(tx, productId)
    const images = await tx.productImage.findMany({ where: { productId }, select: { id: true, position: true } })
    const positions = new Map(images.map(({ id, position }) => [id, position]))
    if (images.length !== ids.length || ids.some((id) => !positions.has(id))) {
      throw new HttpError(409, 'IMAGE_SET_CHANGED', 'The product images changed. Reload before reordering them.')
    }
    for (const [position, id] of ids.entries()) {
      if (positions.get(id) !== position) await tx.productImage.update({ where: { id }, data: { position } })
    }
    await auditProduct(tx, productId, adminId, product.status, product.status, ['imageOrder'])
  })
}

export async function deleteProductImage(productId: string, imageId: string, adminId: string) {
  const { imageKey, images } = await prisma.$transaction(async (tx) => {
    const product = await lockProduct(tx, productId)
    const current = await tx.productImage.findMany({ where: { productId }, orderBy: [...imageOrder] })
    const removed = current.find(({ id }) => id === imageId)
    if (!removed) throw missingImage()

    await tx.productImage.delete({ where: { id: removed.id } })
    const remaining = current.filter(({ id }) => id !== removed.id)
    const images = []
    for (const [position, image] of remaining.entries()) {
      images.push(image.position === position
        ? { id: image.id, updatedAt: image.updatedAt }
        : await tx.productImage.update({ where: { id: image.id }, data: { position }, select: imageFields }))
    }
    await auditProduct(tx, productId, adminId, product.status, product.status, ['images'])
    return { imageKey: removed.imageKey, images }
  })
  // Product keys are unique and never reused. Remove only the detached file, after commit.
  await discardFile(imageKey)
  return { images }
}

export async function readProductImage(id: string, admin: boolean) {
  const row = await prisma.productImage.findFirst({
    where: { id, ...(admin ? {} : { product: { status: 'ACTIVE' } }) }, select: { imageKey: true },
  })
  if (!row) throw missingImage()
  try {
    return await productImageStorage.get(row.imageKey)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw missingImage()
    throw error
  }
}
