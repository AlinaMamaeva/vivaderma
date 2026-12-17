import { useState } from 'react'
import { isAxiosError } from 'axios'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { AddToCart } from '../components/AddToCart'
import { ShopPagination } from '../components/ShopPagination'
import { dollars, getProduct, getProductCategories, getProducts, productImageUrl, publicShopKey, type ProductImage, type PublicProduct } from '../services/api/shop'
import styles from './Shop.module.scss'

function Price({ priceCents, comparisonCents }: Pick<PublicProduct, 'priceCents' | 'comparisonCents'>) {
  return <span className={styles.price}>
    <span>{dollars.format(priceCents / 100)}</span>
    {comparisonCents !== null && <del aria-label={`Original price ${dollars.format(comparisonCents / 100)}`}>{dollars.format(comparisonCents / 100)}</del>}
  </span>
}

function Picture({ image, name, lazy = true }: { image?: ProductImage; name: string; lazy?: boolean }) {
  return image
    ? <img src={productImageUrl(image)} alt={name} loading={lazy ? 'lazy' : 'eager'} className={styles.picture} />
    : <div aria-label="Product image unavailable" role="img" className={styles.picture} />
}

function ProductGrid({ products }: { products: PublicProduct[] }) {
  return <div className={styles.grid}>{products.map((product) => (
    <article key={product.slug} className={styles.card}>
      <Link to={`/shop/${product.slug}`}>
        <Picture image={product.images[0]} name="" />
        <div className={styles.cardBody}>
          <p className={styles.secondary}>{product.brand}</p>
          <h3>{product.name}</h3>
          <Price {...product} />
        </div>
      </Link>
      <div className={styles.cardAction}><AddToCart {...product} /></div>
    </article>
  ))}</div>
}

export function Shop() {
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [sort, setSort] = useState('display')
  const [page, setPage] = useState(1)
  const params = { search: search.trim() || undefined, categoryId: categoryId || undefined, sort, page }
  const list = useQuery({ queryKey: [...publicShopKey, 'products', params], queryFn: ({ signal }) => getProducts(params, signal) })
  const categories = useQuery({ queryKey: [...publicShopKey, 'categories'], queryFn: ({ signal }) => getProductCategories(false, signal) })

  return <main className={styles.page}>
    <div className={styles.content}>
      <h1>Shop</h1>
      <div className={styles.filters}>
        <label>Search products<input type="search" maxLength={120} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></label>
        <label>Category<select value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1) }}>
          <option value="">All categories</option>
          {categories.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Sort by<select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1) }}>
          <option value="display">Display order</option><option value="newest">Newest</option>
          <option value="price-asc">Price, low to high</option><option value="price-desc">Price, high to low</option>
        </select></label>
      </div>
      {categories.isError && <p role="alert">Categories could not be loaded. <button type="button" onClick={() => void categories.refetch()}>Try again</button></p>}
      {list.isPending && <p role="status">Loading products…</p>}
      {list.isError && <p role="alert">Products could not be loaded. <button type="button" onClick={() => void list.refetch()}>Try again</button></p>}
      {!!list.data?.featured.length && <section className={styles.section}><h2>Featured products</h2><ProductGrid products={list.data.featured} /></section>}
      {list.data && <section className={styles.section}>
        <h2>All products</h2>
        {list.data.items.length ? <ProductGrid products={list.data.items} /> : <p>{search || categoryId ? 'No products match your filters.' : 'No products to display yet.'}</p>}
        <ShopPagination page={page} total={list.data.total} onPage={setPage} />
      </section>}
    </div>
  </main>
}

function Gallery({ images, name }: { images: ProductImage[]; name: string }) {
  const [selected, setSelected] = useState<string>()
  const current = images.find((item) => item.id === selected) ?? images[0]
  return <div>
    <Picture image={current} name={name} lazy={false} />
    {images.length > 1 && <div className={styles.thumbnails} role="group" aria-label="Product images">
      {images.map((image, index) => <button key={image.id} type="button" aria-pressed={current.id === image.id}
        aria-label={`Show image ${index + 1}`} onClick={() => setSelected(image.id)}>
        <Picture image={image} name="" />
      </button>)}
    </div>}
  </div>
}

export function ProductPage() {
  const { slug = '' } = useParams()
  const result = useQuery({
    queryKey: [...publicShopKey, 'detail', slug], queryFn: ({ signal }) => getProduct(slug, signal),
    retry: (failures, error) => failures < 2 && !(isAxiosError(error) && [400, 404].includes(error.response?.status ?? 0)),
  })
  const missing = isAxiosError(result.error) && [400, 404].includes(result.error.response?.status ?? 0)
  const product = result.data?.product

  return <main className={styles.page}><div className={styles.content}>
    <Link to="/shop" className={styles.back}>Back to Shop</Link>
    {result.isPending && <p role="status">Loading product…</p>}
    {result.isError && <p role="alert">{missing ? 'This product is unavailable.' : <>The product could not be loaded. <button type="button" onClick={() => void result.refetch()}>Try again</button></>}</p>}
    {product && <article className={styles.detail}>
      <Gallery key={slug} images={product.images} name={product.name} />
      <div className={styles.detailText}>
        <p className={styles.secondary}>{product.brand}</p>
        <h1>{product.name}</h1>
        <Price {...product} />
        {product.size && <p>{product.size}</p>}
        <div className={styles.productAction}><AddToCart {...product} /></div>
        {product.summary && <p>{product.summary}</p>}
        {([
          ['Description', product.description], ['Ingredients', product.ingredients],
          ['How to use', product.usage], ['Precautions', product.precautions],
        ] as const).map(([heading, value]) => value && <section key={heading}><h2>{heading}</h2><p>{value}</p></section>)}
      </div>
    </article>}
    {!!result.data?.related.length && <section className={styles.section}>
      <h2>Related products</h2><ProductGrid products={result.data.related} />
    </section>}
  </div></main>
}
