import { createHash, randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { lockProducts, reservedStock } from './inventory.js'
import { HttpError } from '../middleware/errors.js'
import { maxCartItems, maxCartQuantity } from '../schemas/cart.js'

export const guestCartLifetimeMs = 30 * 24 * 60 * 60_000
export type CartOwner = { userId: string } | { guestToken: string }
type CartChange = { kind: 'add' | 'update'; productId: string; quantity: number }
  | { kind: 'remove'; productId: string } | { kind: 'clear' }

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function whereCartOwner(owner: CartOwner) {
  return 'userId' in owner ? { userId: owner.userId } : { guestDigest: digest(owner.guestToken) }
}

export function cartAvailable(cart: { mergedAt: Date | null; expiresAt: Date | null }) {
  return !cart.mergedAt && (!cart.expiresAt || cart.expiresAt.getTime() > Date.now())
}

async function ensureCart(tx: Prisma.TransactionClient, owner: CartOwner) {
  const id = randomUUID()
  if ('userId' in owner) {
    await tx.$executeRaw`INSERT INTO carts (id, user_id) VALUES (${id}::uuid, ${owner.userId}::uuid)
      ON CONFLICT (user_id) DO NOTHING`
  } else {
    await tx.$executeRaw`INSERT INTO carts (id, guest_digest, expires_at)
      VALUES (${id}::uuid, ${digest(owner.guestToken)}, ${new Date(Date.now() + guestCartLifetimeMs)})
      ON CONFLICT (guest_digest) DO NOTHING`
  }
}

export async function lockCart(tx: Prisma.TransactionClient, owner: CartOwner) {
  const cart = await tx.cart.findUnique({ where: whereCartOwner(owner), select: { id: true } })
  if (!cart) return null
  await tx.$queryRaw`SELECT id FROM carts WHERE id = ${cart.id}::uuid FOR UPDATE`
  return tx.cart.findUnique({ where: { id: cart.id } })
}

const productSelect = {
  id: true, slug: true, name: true, brand: true, priceCents: true, status: true, stock: true,
  images: { orderBy: [{ position: 'asc' }, { id: 'asc' }], take: 1, select: { id: true, updatedAt: true } },
} satisfies Prisma.ProductSelect

export async function readCart(owner: CartOwner, db: Prisma.TransactionClient = prisma) {
  const cart = await db.cart.findUnique({
    where: whereCartOwner(owner),
    include: { items: { orderBy: { productId: 'asc' }, include: { product: { select: productSelect } } } },
  })
  const active = cart && cartAvailable(cart) ? cart : null
  const reserved = await reservedStock(db, active?.items.map(({ productId }) => productId) ?? [])
  const items = active?.items.map(({ quantity, quotedPriceCents, product }) => {
    const published = product.status === 'ACTIVE'
    const usableQuantity = published ? Math.min(quantity, Math.max(0, product.stock - (reserved.get(product.id) ?? 0))) : 0
    return {
      productId: product.id, name: published ? product.name : 'Unavailable product',
      brand: published ? product.brand : '', slug: published ? product.slug : null,
      image: published ? product.images[0] ?? null : null, quantity,
      usableQuantity, unitPriceCents: published ? product.priceCents : null,
      totalCents: usableQuantity * product.priceCents,
      priceChanged: published && quotedPriceCents !== product.priceCents,
      availability: usableQuantity === 0 ? 'unavailable' as const : usableQuantity < quantity ? 'limited' as const : 'available' as const,
    }
  }) ?? []
  return {
    items, count: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotalCents: items.reduce((sum, item) => sum + item.totalCents, 0),
    currency: 'USD' as const, mergeAdjusted: active?.mergeAdjusted ?? false,
  }
}

export async function needsNewGuestToken(guestToken: string) {
  const cart = await prisma.cart.findUnique({ where: { guestDigest: digest(guestToken) }, select: { expiresAt: true, mergedAt: true } })
  return !!cart && !cartAvailable(cart)
}

export async function changeCart(owner: CartOwner, change: CartChange) {
  return prisma.$transaction(async (tx) => {
    if (change.kind === 'add') await ensureCart(tx, owner)
    const cart = await lockCart(tx, owner)
    if (!cart) {
      if (change.kind === 'clear' || change.kind === 'remove') return readCart(owner, tx)
      throw new HttpError(404, 'CART_ITEM_NOT_FOUND', 'This product is no longer in your cart.')
    }
    if (!cartAvailable(cart)) throw new HttpError(409, 'CART_EXPIRED', 'This cart has expired or was merged. Refresh and try again.')
    if (change.kind === 'clear') await tx.cartItem.deleteMany({ where: { cartId: cart.id } })
    else {
      const { productId } = change
      const key = { cartId: cart.id, productId }
      if (change.kind === 'remove') await tx.cartItem.deleteMany({ where: key })
      else {
        const existing = await tx.cartItem.findUnique({ where: { cartId_productId: key } })
        if (!existing && change.kind === 'update') throw new HttpError(404, 'CART_ITEM_NOT_FOUND', 'This product is no longer in your cart.')
        if (!existing && (await tx.cartItem.count({ where: { cartId: cart.id } })) >= maxCartItems) {
          throw new HttpError(409, 'CART_FULL', 'Your cart has reached its product limit.')
        }
        await lockProducts(tx, [productId], true)
        const product = await tx.product.findUnique({ where: { id: productId }, select: { priceCents: true, status: true, stock: true } })
        const quantity = change.kind === 'add' ? (existing?.quantity ?? 0) + change.quantity : change.quantity
        const stock = product ? product.stock - ((await reservedStock(tx, [productId])).get(productId) ?? 0) : 0
        if (!product || product.status !== 'ACTIVE' || stock <= 0) throw new HttpError(409, 'PRODUCT_UNAVAILABLE', 'This product is unavailable.')
        if (quantity > maxCartQuantity || quantity > stock) {
          throw new HttpError(409, 'INSUFFICIENT_STOCK', 'This quantity is unavailable. Choose fewer items.')
        }
        const values = { quantity, quotedPriceCents: product.priceCents, revision: randomUUID() }
        await tx.cartItem.upsert({ where: { cartId_productId: key }, create: { ...key, ...values }, update: values })
      }
    }
    if (cart.mergeAdjusted) await tx.cart.update({ where: { id: cart.id }, data: { mergeAdjusted: false } })
    return readCart(owner, tx)
  })
}

export async function mergeGuestCart(userId: string, guestToken: string) {
  const guest: CartOwner = { guestToken }
  const member: CartOwner = { userId }
  await prisma.$transaction(async (tx) => {
    const source = await lockCart(tx, guest)
    if (!source || !cartAvailable(source)) return
    const incoming = await tx.cartItem.findMany({ where: { cartId: source.id }, orderBy: { productId: 'asc' } })
    if (incoming.length) {
      await ensureCart(tx, member)
      const target = await lockCart(tx, member)
      if (!target) throw new Error('Failed to lock account cart.')
      const previous = await tx.cartItem.findMany({ where: { cartId: target.id }, orderBy: { productId: 'asc' } })
      const desired = new Map(previous.map((item) => [item.productId, { ...item }]))
      for (const item of incoming) {
        const existing = desired.get(item.productId)
        if (existing) existing.quantity += item.quantity
        else desired.set(item.productId, item)
      }
      await lockProducts(tx, [...desired.keys()], true)
      const reserved = await reservedStock(tx, [...desired.keys()])
      const products = await tx.product.findMany({
        where: { id: { in: [...desired.keys()] }, status: 'ACTIVE' }, select: { id: true, stock: true, priceCents: true },
      })
      const availableProducts = new Map(products.map((item) => [item.id, item]))
      const guestPrices = new Map(incoming.map((item) => [item.productId, item.quotedPriceCents]))
      let adjusted = false
      let count = 0
      for (const [productId, item] of desired) {
        const product = availableProducts.get(productId)
        const quantity = count >= maxCartItems ? 0 : Math.min(item.quantity, maxCartQuantity, Math.max(0, (product?.stock ?? 0) - (reserved.get(productId) ?? 0)))
        adjusted ||= quantity !== item.quantity
        const key = { cartId: target.id, productId }
        if (quantity === 0) await tx.cartItem.deleteMany({ where: key })
        else {
          count++
          const guestPrice = guestPrices.get(productId)
          const quotedPriceCents = item.quotedPriceCents === product?.priceCents && guestPrice !== undefined
            ? guestPrice : item.quotedPriceCents
          const values = { quantity, quotedPriceCents, revision: randomUUID() }
          await tx.cartItem.upsert({ where: { cartId_productId: key }, create: { ...key, ...values }, update: values })
        }
      }
      if (adjusted) await tx.cart.update({ where: { id: target.id }, data: { mergeAdjusted: true } })
    }
    await tx.cartItem.deleteMany({ where: { cartId: source.id } })
    await tx.cart.update({ where: { id: source.id }, data: { mergedAt: new Date() } })
  })
}
