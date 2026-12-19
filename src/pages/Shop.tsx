import { isRateLimitError } from '../services/api/client'
import { useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { ChevronDown, ChevronRight, ImageOff, PackageOpen, Search, SearchX, X, ZoomIn } from 'lucide-react'
import { useModalDialog } from '../hooks/useModalDialog'
import { AddToCart } from '../components/AddToCart'
import { usePublicRelease } from '../context/ReleaseContext'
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

const productDetailKey = (slug: string) => [...publicShopKey, 'detail', slug]

function ProductCard({ product }: { product: PublicProduct }) {
  const publicOnly = usePublicRelease()
  // The catalog response omits size. Reuse the public detail query and its cached result.
  const detail = useQuery({
    queryKey: productDetailKey(product.slug),
    queryFn: ({ signal }) => getProduct(product.slug, signal),
    staleTime: 5 * 60_000,
    retry: false,
  })
  const size = detail.data?.product.size

  return <article className={styles.card}>
    <Link className={styles.cardLink} to={`/shop/${product.slug}`}>
      <div className={styles.cardMedia}>
        {product.images[0]
          ? <Picture image={product.images[0]} name="" />
          : <span className={styles.imagePlaceholder} role="img" aria-label="Product image unavailable"><ImageOff size={26} aria-hidden="true" /></span>}
      </div>
      <div className={styles.cardBody}>
        <p className={styles.brand}>{product.brand}</p>
        <h3>{product.name}</h3>
        {size && <p className={styles.size}>{size}</p>}
        <Price {...product} />
      </div>
    </Link>
    {!publicOnly && <div className={styles.cardAction} data-in-stock={product.inStock}><AddToCart {...product} /></div>}
  </article>
}

function ProductGrid({ products }: { products: PublicProduct[] }) {
  return <div className={styles.grid}>{products.map((product) => <ProductCard key={product.slug} product={product} />)}</div>
}

export function Shop() {
  const publicOnly = usePublicRelease()
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [sort, setSort] = useState('display')
  const [page, setPage] = useState(1)
  const params = { search: search.trim() || undefined, categoryId: categoryId || undefined, sort, page }
  const list = useQuery({ queryKey: [...publicShopKey, 'products', params], queryFn: ({ signal }) => getProducts(params, signal) })
  const categories = useQuery({ queryKey: [...publicShopKey, 'categories'], queryFn: ({ signal }) => getProductCategories(false, signal) })

  const filtered = Boolean(params.search || params.categoryId)
  const count = list.data?.total

  function clearFilters() {
    setSearch('')
    setCategoryId('')
    setPage(1)
  }

  return <main className={`${styles.page} ${styles.catalogPage}`}>
    <div className={styles.content}>
      <header className={styles.catalogIntro}>
        <h1>Shop Skincare</h1>
        <p>Explore skincare essentials from Viva Derma, from daily cleansers to the finishing steps of your routine.</p>
        {publicOnly && <p>Prices are displayed in USD. Online purchasing and payment are currently unavailable. <Link to="/contact">Contact us</Link> for product inquiries.</p>}
      </header>

      <div className={styles.filters} role="group" aria-label="Catalog filters">
        <label>Search products
          <span className={styles.searchField}><Search size={18} aria-hidden="true" />
            <input type="search" maxLength={120} value={search} placeholder="Product name or brand"
              onChange={(event) => { setSearch(event.target.value); setPage(1) }} />
          </span>
        </label>
        <label>Category<select value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1) }}>
          <option value="">All categories</option>
          {categories.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Sort by<select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1) }}>
          <option value="display">Recommended</option><option value="newest">Newest</option>
          <option value="price-asc">Price, low to high</option><option value="price-desc">Price, high to low</option>
        </select></label>
        {categories.isError && <div className={styles.categoryFeedback} role="alert">
          <p>Categories could not be loaded.</p>
          <button type="button" onClick={() => void categories.refetch()}>Try again</button>
        </div>}
      </div>

      {list.isPending && <div className={styles.loading}>
        <p role="status">Loading products…</p>
        <div className={styles.grid} aria-hidden="true">{[1, 2, 3, 4].map((id) => <div className={styles.placeholderCard} key={id} />)}</div>
      </div>}
      {list.isError && <div className={styles.catalogState} role="alert">
        <p>Products could not be loaded.</p>
        <button type="button" onClick={() => void list.refetch()}>Try again</button>
      </div>}
      {!!list.data?.featured.length && <section className={styles.section}>
        <h2>Featured products</h2><ProductGrid products={list.data.featured} />
      </section>}
      {list.data && <section className={styles.section} aria-labelledby="catalog-results">
        <div className={styles.resultsHeading}>
          <h2 id="catalog-results">{filtered ? 'Search results' : 'All products'}</h2>
          <p role="status">{count?.toLocaleString('en-US')} {count === 1 ? 'product' : 'products'}</p>
        </div>
        {list.data.items.length ? <ProductGrid products={list.data.items} /> : <div className={styles.catalogState}>
          {filtered ? <SearchX aria-hidden="true" size={25} /> : <PackageOpen aria-hidden="true" size={25} />}
          <h3>{filtered ? 'No matching products' : 'No products available yet'}</h3>
          <p>{filtered ? 'Try a different name or brand, or choose another category.' : 'Check back for skincare products from Viva Derma.'}</p>
          {filtered && <button type="button" onClick={clearFilters}>Clear filters</button>}
        </div>}
        <ShopPagination page={page} total={list.data.total} onPage={setPage} />
      </section>}
    </div>
  </main>
}

function Gallery({ images, name }: { images: ProductImage[]; name: string }) {
  const [selected, setSelected] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(expanded, closeButton, opener)
  const current = images.find((item) => item.id === selected) ?? images[0]

  return <div className={styles.gallery}>
    {current ? <button ref={opener} type="button" className={styles.galleryImage}
      aria-label={`Enlarge image of ${name}`} aria-haspopup="dialog" onClick={() => setExpanded(true)}>
      <Picture image={current} name="" lazy={false} />
      <span className={styles.zoomIcon}><ZoomIn size={19} aria-hidden="true" /></span>
    </button> : <div className={styles.galleryImage}>
      <span className={styles.imagePlaceholder} role="img" aria-label="Product image unavailable"><ImageOff size={32} aria-hidden="true" /></span>
    </div>}
    {images.length > 1 && <div className={styles.thumbnails} role="group" aria-label="Product images">
      {images.map((image, index) => <button key={image.id} type="button" aria-pressed={current?.id === image.id}
        aria-label={`Show image ${index + 1}`} onClick={() => setSelected(image.id)}>
        <Picture image={image} name="" />
      </button>)}
    </div>}
    {expanded && current && <dialog ref={dialog} className={styles.imageDialog} aria-labelledby="product-image-preview"
      onCancel={(event) => { event.preventDefault(); setExpanded(false) }}
      onClick={(event) => { if (event.target === event.currentTarget) setExpanded(false) }}>
      <div className={styles.previewHeader}>
        <h2 id="product-image-preview">{name}</h2>
        <button type="button" ref={closeButton} aria-label="Close image preview" onClick={() => setExpanded(false)}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <Picture image={current} name={name} lazy={false} />
    </dialog>}
  </div>
}

export function ProductPage() {
  const publicOnly = usePublicRelease()
  const { slug = '' } = useParams()
  const result = useQuery({
    queryKey: productDetailKey(slug), queryFn: ({ signal }) => getProduct(slug, signal),
    retry: (failures, error) => failures < 2 && !isRateLimitError(error) && !(isAxiosError(error) && [400, 404].includes(error.response?.status ?? 0)),
  })
  const missing = isAxiosError(result.error) && [400, 404].includes(result.error.response?.status ?? 0)
  const product = result.data?.product

  const details = product ? [
    ['Product Description', product.description],
    ['Ingredients', product.ingredients],
    ['How to Use', product.usage],
    ['Precautions', product.precautions],
  ].filter(([, value]) => value?.trim()) : []

  return <main className={`${styles.page} ${styles.productPage}`}><div className={styles.content}>
    <nav className={styles.breadcrumb} aria-label="Breadcrumb">
      <ol>
        <li><Link to="/">Home</Link></li>
        <li><ChevronRight size={15} aria-hidden="true" /><Link to="/shop">Shop Skincare</Link></li>
        {product && <li aria-current="page"><ChevronRight size={15} aria-hidden="true" /><span>{product.name}</span></li>}
      </ol>
    </nav>
    {result.isPending && <div className={styles.catalogState} role="status"><p>Loading product…</p></div>}
    {result.isError && <div className={styles.catalogState} role="alert">
      <p>{missing ? 'This product is unavailable.' : 'The product could not be loaded.'}</p>
      {!missing && <button type="button" onClick={() => void result.refetch()}>Try again</button>}
    </div>}
    {product && <article className={styles.detail}>
      <Gallery key={slug} images={product.images} name={product.name} />
      <div className={styles.detailText}>
        <header>
          <p className={styles.brand}>{product.brand}</p>
          <h1>{product.name}</h1>
          <div className={styles.productFacts}>
            {product.size && <span>{product.size}</span>}
            <span className={styles.availability} data-in-stock={product.inStock}>{product.inStock ? 'In stock' : 'Out of stock'}</span>
          </div>
        </header>
        <div className={styles.detailPrice}><Price {...product} /></div>
        {product.summary?.trim() && <p className={styles.summary}>{product.summary}</p>}
        <div className={styles.productAction} data-in-stock={product.inStock}>
          {publicOnly ? <p>Prices are displayed in USD. Online purchasing is currently unavailable. <Link to="/contact">Contact us</Link> for product inquiries.</p> : <AddToCart key={product.id} {...product} purchase={{ priceCents: product.priceCents, quantityClass: styles.quantity }} />}
        </div>
        {details.length > 0 && <div className={styles.productSections}>
          {details.map(([heading, value]) => <details key={heading}>
            <summary>{heading}<ChevronDown size={18} aria-hidden="true" /></summary>
            <p>{value}</p>
          </details>)}
        </div>}
      </div>
    </article>}
    {!!result.data?.related.length && <section className={styles.section} aria-labelledby="related-products">
      <h2 id="related-products">Related Products</h2><ProductGrid products={result.data.related} />
    </section>}
  </div></main>
}
