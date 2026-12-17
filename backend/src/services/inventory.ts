import { prisma } from '../config/database.js'
import { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'

export async function lockProduct(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`
  const product = await tx.product.findUnique({ where: { id } })
  if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.')
  return product
}

export async function lockProducts(tx: Prisma.TransactionClient, ids: string[], shared = false) {
  if (!ids.length) return
  const keys = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))
  if (shared) await tx.$queryRaw`SELECT id FROM products WHERE id IN (${keys}) ORDER BY id FOR SHARE`
  else await tx.$queryRaw`SELECT id FROM products WHERE id IN (${keys}) ORDER BY id FOR UPDATE`
}

export async function reservedStock(db: Prisma.TransactionClient, ids: string[], now = new Date()) {
  if (!ids.length) return new Map<string, number>()
  const rows = await db.inventoryReservation.groupBy({
    by: ['productId'], where: { productId: { in: ids }, releasedAt: null, OR: [{ stripeHold: true }, { expiresAt: { gt: now } }] },
    _sum: { quantity: true },
  })
  return new Map(rows.map(({ productId, _sum }) => [productId, _sum.quantity ?? 0]))
}

// Call with the product locked or newly created in this transaction.
export async function setStock(tx: Prisma.TransactionClient, product: { id: string; stock: number }, next: number, reason: string, adminId: string | null) {
  if (next < 0 || next > 1_000_000) throw new HttpError(409, 'STOCK_RANGE', 'The resulting stock quantity is outside the allowed range.')
  if (next < ((await reservedStock(tx, [product.id])).get(product.id) ?? 0)) {
    throw new HttpError(409, 'STOCK_RESERVED', 'Stock cannot fall below active reservations.')
  }
  if (product.stock === next) return
  await tx.product.update({ where: { id: product.id }, data: { stock: next, stockVersion: { increment: 1 } } })
  const movement = await tx.inventoryMovement.create({ data: {
    productId: product.id, previousStock: product.stock, newStock: next, quantityDelta: next - product.stock, reason, adminId,
  } })
  if (adminId) await tx.adminStatusChange.create({ data: {
    resource: 'INVENTORY_MOVEMENT', recordId: movement.id, adminId,
    previousStatus: String(product.stock), nextStatus: String(next), changedFields: ['stock'],
  } })
}

export async function adjustStock(id: string, delta: number, reason: string, adminId: string) {
  await prisma.$transaction(async (tx) => {
    const product = await lockProduct(tx, id)
    await setStock(tx, product, product.stock + delta, reason, adminId)
  })
}

export function inventoryHistory(id: string, page: number, limit: number) {
  const where = { productId: id }
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id }, select: { stock: true } })
    if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.')
    const items = await tx.inventoryMovement.findMany({ where, skip: (page - 1) * limit, take: limit,
      select: { id: true, previousStock: true, newStock: true, quantityDelta: true, reason: true, adminId: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
    const total = await tx.inventoryMovement.count({ where })
    const reserved = (await reservedStock(tx, [id])).get(id) ?? 0
    return { stock: product.stock, reserved, available: Math.max(0, product.stock - reserved), items, total }
  }, { isolationLevel: 'RepeatableRead' })
}
