import { rateLimit, ipIdentity } from '../middleware/rate-limit.js'
import { Router, json, type RequestHandler } from 'express'
import { requireTrustedOrigin } from '../middleware/auth.js'
import { HttpError } from '../middleware/errors.js'
import { readPhoto } from '../middleware/image-upload.js'
import { adminShopFilters, categoryDraft, imageOrder, inventoryPage, stockAdjustment, productDraft, productSlug, publicShopFilters, shopId } from '../schemas/shop.js'
import { archiveProduct, deleteProduct, deleteProductImage, listAdminProducts, listProductCategories, listPublicProducts, readAdminProduct, readProductImage, readPublicProduct, reorderProductImages, saveProduct, saveProductCategory, storeProductImage } from '../services/shop.js'

import { adjustStock, inventoryHistory } from '../services/inventory.js'

export const publicShopRouter = Router()
export const adminShopRouter = Router()
const edit = [requireTrustedOrigin, json({ limit: '128kb' })]

function image(admin: boolean): RequestHandler {
  return async (req, res) => {
    const file = await readProductImage(shopId.parse(req.params.imageId), admin)
    res.set('X-Content-Type-Options', 'nosniff').type('image/webp').send(file)
  }
}

publicShopRouter.get('/products', rateLimit('catalog', ipIdentity), async (req, res) => {
  res.json(await listPublicProducts(publicShopFilters.parse(req.query)))
})
publicShopRouter.get('/products/:slug', rateLimit('catalog', ipIdentity), async (req, res) => {
  res.json(await readPublicProduct(productSlug.parse(req.params.slug)))
})
publicShopRouter.get('/categories', rateLimit('catalog', ipIdentity), async (_req, res) => {
  res.json(await listProductCategories(true))
})
publicShopRouter.get('/images/:imageId', rateLimit('publicImages', ipIdentity), image(false))

adminShopRouter.get('/products', async (req, res) => {
  res.json(await listAdminProducts(adminShopFilters.parse(req.query)))
})
adminShopRouter.get('/products/:id', async (req, res) => {
  res.json(await readAdminProduct(shopId.parse(req.params.id)))
})
adminShopRouter.post('/products', ...edit, async (req, res) => {
  res.status(201).json(await saveProduct(productDraft.parse(req.body), res.locals.user.id))
})
adminShopRouter.put('/products/:id', ...edit, async (req, res) => {
  res.json(await saveProduct(productDraft.parse(req.body), res.locals.user.id, shopId.parse(req.params.id)))
})
adminShopRouter.delete('/products/:id', requireTrustedOrigin, async (req, res) => {
  await deleteProduct(shopId.parse(req.params.id), res.locals.user.id)
  res.sendStatus(204)
})
adminShopRouter.post('/products/:id/archive', requireTrustedOrigin, async (req, res) => {
  await archiveProduct(shopId.parse(req.params.id), res.locals.user.id)
  res.sendStatus(204)
})
adminShopRouter.get('/categories', async (_req, res) => {
  res.json(await listProductCategories(false))
})
adminShopRouter.post('/categories', ...edit, async (req, res) => {
  res.status(201).json(await saveProductCategory(categoryDraft.parse(req.body).name, res.locals.user.id))
})
adminShopRouter.put('/categories/:id', ...edit, async (req, res) => {
  res.json(await saveProductCategory(categoryDraft.parse(req.body).name, res.locals.user.id, shopId.parse(req.params.id)))
})
adminShopRouter.get('/images/:imageId', image(true))

function upload(replace: boolean): RequestHandler {
  return async (req, res) => {
    if (!req.file) throw new HttpError(400, 'IMAGE_REQUIRED', 'Choose an image to upload.')
    await storeProductImage(shopId.parse(req.params.id), req.file.buffer, res.locals.user.id,
      replace ? shopId.parse(req.params.imageId) : undefined)
    res.sendStatus(204)
  }
}
adminShopRouter.post('/products/:id/images', requireTrustedOrigin, rateLimit('adminImageUpload'), readPhoto, upload(false))
adminShopRouter.put('/products/:id/images/order', ...edit, async (req, res) => {
  await reorderProductImages(shopId.parse(req.params.id), imageOrder.parse(req.body).ids, res.locals.user.id)
  res.sendStatus(204)
})
adminShopRouter.put('/products/:id/images/:imageId', requireTrustedOrigin, rateLimit('adminImageUpload'), readPhoto, upload(true))
adminShopRouter.delete('/products/:id/images/:imageId', requireTrustedOrigin, async (req, res) => {
  res.json(await deleteProductImage(shopId.parse(req.params.id), shopId.parse(req.params.imageId), res.locals.user.id))
})

adminShopRouter.get('/products/:id/inventory', async (req, res) => {
  const { page, limit } = inventoryPage.parse(req.query)
  res.json(await inventoryHistory(shopId.parse(req.params.id), page, limit))
})
adminShopRouter.post('/products/:id/inventory', ...edit, async (req, res) => {
  const { delta, reason } = stockAdjustment.parse(req.body)
  await adjustStock(shopId.parse(req.params.id), delta, reason, res.locals.user.id)
  res.sendStatus(204)
})
