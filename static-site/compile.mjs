import { lstat, readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { z } from 'zod'

const text = n => z.string().trim().max(n).refine(s => !s.includes('\0'))
const title = text(120).refine(Boolean)
const slug = z.string().max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
const file = z.string().max(100).regex(/^[a-z0-9_-]+\.(jpeg|jpg|png|webp)$/)
const cents = z.int().min(0).max(10_000_000)
const category = z.strictObject({ id: z.uuid(), name: title })
const common = { name: title, displayOrder: z.int().min(0).max(1_000_000), summary: text(500) }
const treatment = z.strictObject({
  ...common, id: slug.max(64), duration: z.int().positive().max(720), priceCents: cents.nullable(),
  details: text(5000), image: file.nullable(),
  category: category.extend({ acneProgram: z.boolean() }).nullable(),
})
const product = z.strictObject({
  ...common, id: z.uuid(), slug, brand: title, category, priceCents: cents,
  comparisonCents: cents.nullable(), featured: z.boolean(), inStock: z.boolean(),
  description: text(5000), ingredients: text(5000), usage: text(5000),
  precautions: text(5000), size: text(120), createdAt: z.iso.datetime(),
  images: z.array(file).max(12), status: z.literal('ACTIVE'),
}).refine(p => p.comparisonCents === null || p.comparisonCents > p.priceCents)
const schema = z.strictObject({
  version: z.literal(1), treatments: z.array(treatment).max(100), products: z.array(product).max(500),
})
const hash = data => createHash('sha256').update(data).digest('hex')
async function input(path, limit) {
  const stat = await lstat(path)
  assert(stat.isFile() && stat.nlink === 1 && stat.size <= limit)
  return readFile(path)
}
export async function compile(root, output) {
  const media = root + '/media'
  assert((await lstat(root)).isDirectory() && (await lstat(media)).isDirectory())
  const { treatments, products } = schema.parse(JSON.parse(await input(root+'/public.json', 2_000_000)))
  for (const rows of [products,treatments]) {
    assert(new Set(rows.map(r => r.id)).size === rows.length)
    const categories = new Map()
    for (const {category: c} of rows) if (c) {
      const label = JSON.stringify(c)
      assert(!categories.has(c.id) || categories.get(c.id) === label)
      categories.set(c.id, label)
    }
    rows.sort((a,b) => a.displayOrder-b.displayOrder || a.name.localeCompare(b.name,'en') || a.id.localeCompare(b.id))
  }
  assert(new Set(products.map(p => p.slug)).size === products.length)
  const files = new Set([...products.flatMap(p=>p.images), ...treatments.map(t=>t.image).filter(Boolean)])
  assert.deepEqual(new Set((await readdir(media)).filter(n=>n!=='.keep')), files)
  const assets = new Map()
  let bytes = 0
  for (const name of [...files].sort()) {
    const source = await input(media+'/'+name, 6_000_000)
    const decoder = sharp(source,{limitInputPixels:16_000_000,failOn:'warning'})
    const info = await decoder.metadata()
    assert(['jpeg','png','webp'].includes(info.format) && (info.pages ?? 1) === 1)
    const image = await decoder.rotate().resize(1600,1600,{fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer()
    bytes += image.length
    assert(image.length <= 1_500_000 && bytes <= 32_000_000)
    assets.set(name,{id:hash(image),data:image.toString('base64')})
  }
  const images = {}
  for (const row of treatments) {
    row.hasImage = !!row.image
    if (row.image) images['/api/treatments/'+row.id+'/image'] = assets.get(row.image).data
    delete row.image
    row.preparation = row.aftercare = ''
  }
  for (const item of products) {
    assert(new Set(item.images).size === item.images.length)
    delete item.status
    item.currency = 'USD'
    item.images = item.images.map(name=>{
      const {id,data} = assets.get(name)
      images['/api/shop/images/'+id] = data
      return {id,updatedAt:id}
    })
  }
  const snapshot = JSON.stringify({products,treatments,images})
  assert(Buffer.byteLength(snapshot) <= 48_000_000)
  await mkdir(output)
  await writeFile(output+'/snapshot.json',snapshot)
  await writeFile(output+'/sha256',hash(snapshot))
  console.log('Public snapshot',hash(snapshot),products.length,treatments.length,files.size)
}
