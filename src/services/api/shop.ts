import { apiClient } from './client'

export type ProductStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
export type ProductCategory = { id: string; name: string }
export type ProductImage = { id: string; updatedAt: string }
type ProductInfo = {
  slug: string
  name: string
  brand: string
  summary: string
  priceCents: number
  comparisonCents: number | null
  featured: boolean
}
type ProductDetails = { description: string; ingredients: string; usage: string; precautions: string; size: string }
export type ProductDraft = ProductInfo & ProductDetails & {
  sku: string; categoryId: string; stripeTaxCode?: string | null; stock: number; lowStockThreshold: number; status: ProductStatus; displayOrder: number
}
type Assets = { category: ProductCategory; images: ProductImage[] }
export type PublicProduct = ProductInfo & Assets & { id: string; inStock: boolean; currency: 'USD' }
export type AdminProduct = ProductDraft & Assets & { id: string; stockVersion: number }
type Listing<T> = { items: T[]; total: number }
type AdminListing = Listing<AdminProduct> & { stats: { all: number; active: number; low: number; out: number } }

export const shopPageSize = 12
export const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const adminShopKey = ['admin', 'shop']
export const publicShopKey = ['shop']

export async function getProducts(params: Record<string, string | number | undefined>, signal: AbortSignal) {
  return (await apiClient.get<Listing<PublicProduct> & { featured: PublicProduct[] }>('/shop/products', {
    params: { ...params, limit: shopPageSize }, signal,
  })).data
}

export async function getProduct(slug: string, signal: AbortSignal) {
  return (await apiClient.get<{ product: PublicProduct & ProductDetails; related: PublicProduct[] }>(
    '/shop/products/' + encodeURIComponent(slug), { signal },
  )).data
}

export async function getProductCategories(admin: boolean, signal: AbortSignal) {
  return (await apiClient.get<ProductCategory[]>(admin ? '/admin/shop/categories' : '/shop/categories', { signal })).data
}

export async function getAdminProducts(params: Record<string, string | number | undefined>, signal: AbortSignal) {
  return (await apiClient.get<AdminListing>('/admin/shop/products', { params: { ...params, limit: shopPageSize }, signal })).data
}

export async function getAdminProduct(id: string, signal: AbortSignal) {
  return (await apiClient.get<AdminProduct>('/admin/shop/products/' + id, { signal })).data
}

export async function saveProduct(data: ProductDraft & { expectedStockVersion?: number; stockReason?: string }, id?: string) {
  const path = '/admin/shop/products'
  const response = id ? await apiClient.put<{ id: string }>(path + '/' + id, data) : await apiClient.post<{ id: string }>(path, data)
  return response.data
}

export async function deleteProduct(id: string) {
  await apiClient.delete('/admin/shop/products/' + id)
}

export async function archiveProduct(id: string) {
  await apiClient.post('/admin/shop/products/' + id + '/archive')
}

export async function saveProductCategory(name: string, id: string) {
  const path = '/admin/shop/categories'
  if (id) await apiClient.put(path + '/' + id, { name })
  else await apiClient.post(path, { name })
}

export function productImageUrl({ id, updatedAt }: ProductImage, admin = false) {
  return apiClient.getUri({ url: `${admin ? '/admin' : ''}/shop/images/${id}`, params: { v: updatedAt } })
}

export async function uploadProductImage(productId: string, file: File, replaceId?: string) {
  const form = new FormData()
  form.append('photo', file)
  const path = `/admin/shop/products/${productId}/images`
  if (replaceId) await apiClient.put(path + '/' + replaceId, form)
  else await apiClient.post(path, form)
}

export async function deleteProductImage(productId: string, imageId: string) {
  return (await apiClient.delete<{ images: ProductImage[] }>(`/admin/shop/products/${productId}/images/${imageId}`)).data
}

export async function saveProductImageOrder(productId: string, ids: string[]) {
  await apiClient.put(`/admin/shop/products/${productId}/images/order`, { ids })
}

export type InventoryMovement = {
  id: string; previousStock: number; newStock: number; quantityDelta: number; reason: string
  adminId: string | null; createdAt: string
}

export async function getInventory(productId: string, page: number, signal: AbortSignal) {
  return (await apiClient.get<Listing<InventoryMovement> & { stock: number; reserved: number; available: number }>(`/admin/shop/products/${productId}/inventory`, {
    params: { page, limit: shopPageSize }, signal,
  })).data
}

export async function adjustInventory(productId: string, delta: number, reason: string) {
  await apiClient.post(`/admin/shop/products/${productId}/inventory`, { delta, reason })
}
