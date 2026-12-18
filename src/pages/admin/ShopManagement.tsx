import { AssistedTextarea } from '../../components/WritingAssistant'
import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useBlocker, useSearchParams } from 'react-router'
import { isAxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, ArrowLeft, ArrowRight, ExternalLink, Box, CircleCheck, Package, PackageOpen, Pencil, Plus, Search, Tags, TriangleAlert, ChevronDown, ImagePlus, ImageUp, Star, Trash2, X, type LucideIcon } from 'lucide-react'
import { useModalDialog } from '../../hooks/useModalDialog'
import { ShopPagination } from '../../components/ShopPagination'
import {
  adjustInventory, adminShopKey, archiveProduct, deleteProduct, deleteProductImage, dollars, getAdminProduct, getAdminProducts, getInventory, getProductCategories, productImageUrl,
  publicShopKey, shopPageSize, saveProduct, saveProductCategory, saveProductImageOrder, uploadProductImage,
  type AdminProduct, type ProductCategory,
} from '../../services/api/shop'
import type { ApiErrorResponse } from '../../types/api'
import { authErrorMessage } from '../../services/api/auth'
import { AdminFeedback, StatusBadge, UpdateFeedback, displayReceived, statusLabel } from './AdminUi'
import styles from './AdminPages.module.scss'
import editor from './ClinicManagement.module.scss'
import { WorkspaceMetrics } from './AdminWorkspace'
import actions from './AdminWorkspace.module.scss'
import heading from '../../components/VisitHistory.module.scss'
import filtersStyle from '../Notifications.module.scss'
import shop from './ShopManagement.module.scss'

const detailKey = (id: string) => [...adminShopKey, 'product', id]
const statusOptions = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const

function useRefreshShop() {
  const client = useQueryClient()
  return async () => {
    await Promise.all([adminShopKey, publicShopKey].map((queryKey) => client.invalidateQueries({ queryKey })))
  }
}

const imageTypes = 'image/jpeg,image/png,image/webp'
const moneyPattern = /^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/

function priceInCents(value: string) {
  if (!moneyPattern.test(value)) return NaN
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

function ImagePreview({ file }: { file: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  return url ? <img src={url} alt="" /> : null
}

function IconAction({ icon: Icon, label, tooltip = label, disabled, danger, onClick }: {
  icon: LucideIcon; label: string; tooltip?: string; disabled?: boolean; danger?: boolean
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  const id = useId()
  const [dismissed, setDismissed] = useState(false)

  return <span className={shop.imageAction} onMouseLeave={() => setDismissed(false)} onBlur={() => setDismissed(false)}>
    <button type="button" className={shop.imageIcon} data-danger={danger || undefined} disabled={disabled}
      aria-label={label} aria-describedby={tooltip === label || dismissed ? undefined : id}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setDismissed(true)
      }} onClick={onClick}>
      <Icon size={16} aria-hidden="true" />
    </button>
    <span id={id} role="tooltip" className={shop.imageTooltip} hidden={dismissed}>{tooltip}</span>
  </span>
}

type ImageReview = { id: string; label: string } & ({ action: 'delete' } | { action: 'replace'; file: File })

function ProductImages({ product, disabled, report }: {
  product: AdminProduct; disabled: boolean; report: (state: { dirty: boolean; busy: boolean }) => void
}) {
  const refresh = useRefreshShop()
  const client = useQueryClient()
  const [review, setReview] = useState<ImageReview>()
  const uploadInput = useRef<HTMLInputElement>(null)
  const replacementInput = useRef<HTMLInputElement>(null)
  const replacementTarget = useRef<{ id: string; label: string } | undefined>(undefined)
  const reviewTrigger = useRef<HTMLButtonElement>(null)
  const cancelReview = useRef<HTMLButtonElement>(null)
  const deletionNotice = useRef<HTMLParagraphElement>(null)
  const dialog = useModalDialog(!!review, cancelReview, reviewTrigger)
  const [files, setFiles] = useState<{ file: File; id: string }[]>([])
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const upload = useMutation({
    mutationFn: async ({ batch, replaceId }: { batch: typeof files; replaceId?: string }) => {
      for (const [index, { file, id }] of batch.entries()) {
        try {
          await uploadProductImage(product.id, file, replaceId)
        } catch (reason) {
          throw new Error(`${index} of ${batch.length} images saved. ${file.name}: ${authErrorMessage(reason, 'Upload failed.')}`)
        }
        if (!replaceId) setFiles((current) => current.filter((item) => item.id !== id))
      }
    },
    onSuccess: (_result, { replaceId }) => { if (replaceId) setReview(undefined) },
    onSettled: refresh,
  })
  const order = useMutation({ mutationFn: (ids: string[]) => saveProductImageOrder(product.id, ids), onSettled: refresh })
  const remove = useMutation({
    mutationFn: (id: string) => deleteProductImage(product.id, id),
    onSuccess: async ({ images }) => {
      await client.cancelQueries({ queryKey: detailKey(product.id), exact: true })
      client.setQueryData<AdminProduct>(detailKey(product.id), (current) => current && { ...current, images })
      setReview(undefined)
    },
    onSettled: refresh,
  })
  const busy = upload.isPending || order.isPending || remove.isPending
  const pending = disabled || busy
  const dirty = files.length > 0 || review?.action === 'replace'
  const remaining = 12 - product.images.length
  const reviewingDelete = review?.action === 'delete'
  const reviewError = reviewingDelete ? remove.error : upload.error

  useEffect(() => { report({ dirty, busy }) }, [busy, dirty, report])

  useEffect(() => {
    if (remove.isSuccess) deletionNotice.current?.focus({ preventScroll: true })
  }, [remove.isSuccess])

  useEffect(() => {
    if (upload.isSuccess && upload.variables.replaceId) reviewTrigger.current?.focus({ preventScroll: true })
  }, [upload.isSuccess, upload.variables])

  function validImage(file: File) {
    return imageTypes.split(',').includes(file.type) && file.size > 0 && file.size <= 8 * 1024 * 1024
  }

  function selectFiles(batch: File[]) {
    if (pending || !batch.length) return
    setError('')
    upload.reset()
    if (batch.length + files.length > remaining) {
      setError(`There are ${remaining} image slots left. Remove a queued image or choose fewer files.`)
      return
    }
    if (batch.some((file) => !validImage(file))) {
      setError('Choose JPEG, PNG, or WebP images up to 8 MB each.')
      return
    }
    setFiles((current) => [...current, ...batch.map((file) => ({ file, id: crypto.randomUUID() }))])
  }

  function move(from: number, to: number) {
    if (pending) return
    upload.reset()
    const ids = product.images.map(({ id }) => id)
    ids.splice(to, 0, ...ids.splice(from, 1))
    order.mutate(ids)
  }

  function closeReview() {
    if (busy) return
    if (!reviewingDelete) upload.reset()
    setReview(undefined)
  }

  return <>
    <input ref={replacementInput} type="file" accept={imageTypes} hidden disabled={pending} onChange={(event) => {
      const file = event.target.files?.[0]
      const target = replacementTarget.current
      event.currentTarget.value = ''
      replacementTarget.current = undefined
      if (!file || !target || pending) return
      setError('')
      upload.reset()
      if (!validImage(file)) {
        setError('Choose a JPEG, PNG, or WebP image up to 8 MB.')
        return
      }
      setReview({ ...target, action: 'replace', file })
    }} />
    {remaining > 0 ? <div className={shop.dropzone} data-dragging={dragging || undefined}
      onDragOver={(event) => { event.preventDefault(); if (!pending) setDragging(true) }}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
      onDrop={(event) => { event.preventDefault(); setDragging(false); selectFiles(Array.from(event.dataTransfer.files)) }}>
      <div className={shop.uploadHint}>
        <ImagePlus size={20} aria-hidden="true" />
        <div><p>Drop images here</p><small>JPEG, PNG, or WebP · 8 MB each · {remaining} of 12 slots open</small></div>
      </div>
      <input ref={uploadInput} type="file" multiple accept={imageTypes} hidden disabled={pending}
        onChange={(event) => { selectFiles(Array.from(event.target.files ?? [])); event.currentTarget.value = '' }} />
      <button className={`${actions.secondary} ${shop.uploadButton}`} type="button" disabled={pending} onClick={() => uploadInput.current?.click()}>
        <ImageUp size={16} aria-hidden="true" /> Choose images
      </button>
    </div> : <p className={shop.muted}>All 12 image slots are in use.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {files.length > 0 && <div className={shop.queuedImages}>
      <div className={shop.imageHeader}><h4>Ready to upload</h4>
        <button type="button" className={actions.primary} disabled={pending}
          onClick={() => { order.reset(); upload.mutate({ batch: files }) }}>Upload {files.length === 1 ? 'image' : `${files.length} images`}</button>
      </div>
      <ul className={shop.queuedList}>{files.map(({ file, id }) => <li key={id}>
        <span className={shop.queuedThumb}><ImagePreview file={file} /></span><span className={shop.queuedName}>{file.name}</span>
        <IconAction icon={X} label={`Remove queued image ${file.name}`} tooltip="Remove from queue" disabled={pending}
          onClick={() => setFiles((current) => current.filter((item) => item.id !== id))} />
      </li>)}</ul>
    </div>}
    {product.images.length > 0 && <ol className={shop.imageGrid} aria-label="Saved product images">{product.images.map((image, index) => {
      const primary = index === 0
      const label = primary ? 'the primary image' : `image ${index + 1}`
      return <li key={image.id}>
        <div className={shop.savedThumb}>
          <img src={productImageUrl(image, true)} alt={`${product.name} image ${index + 1}`} />
          {primary && <span className={shop.primaryImage}><Star size={12} aria-hidden="true" /> Primary</span>}
        </div>
        <div className={shop.imageToolbar}>
          <IconAction icon={ArrowLeft} label={`Move image ${index + 1} left`} disabled={pending || primary} onClick={() => move(index, index - 1)} />
          <IconAction icon={ArrowRight} label={`Move image ${index + 1} right`} disabled={pending || index === product.images.length - 1} onClick={() => move(index, index + 1)} />
          <IconAction icon={Star} label={`Make image ${index + 1} primary`} tooltip="Make primary" disabled={pending || primary} onClick={() => move(index, 0)} />
          <IconAction icon={ImageUp} label={`Replace ${label}`} tooltip="Replace image" disabled={pending} onClick={(event) => {
            reviewTrigger.current = event.currentTarget
            replacementTarget.current = { id: image.id, label }
            replacementInput.current?.click()
          }} />
          <IconAction icon={Trash2} label={`Delete ${label}`} tooltip="Delete image" disabled={pending} danger onClick={(event) => {
            reviewTrigger.current = event.currentTarget
            remove.reset()
            setReview({ id: image.id, label, action: 'delete' })
          }} />
        </div>
      </li>
    })}</ol>}
    {upload.isPending && !review && <p role="status">Uploading images…</p>}
    {upload.isSuccess && <p role="status" className={shop.success}>{upload.variables.replaceId ? 'Image replaced.' : 'Images saved.'}</p>}
    {upload.error && !upload.variables?.replaceId && <p role="alert" className={styles.error}>{upload.error.message}</p>}
    <p ref={deletionNotice} tabIndex={-1} role="status" className={shop.success} hidden={!remove.isSuccess}>Image deleted.</p>
    {review && createPortal(<dialog ref={dialog} className={shop.dialog} aria-labelledby="shop-review-image" aria-describedby="shop-review-image-detail"
      onCancel={(event) => { event.preventDefault(); closeReview() }}>
      <h2 id="shop-review-image">{reviewingDelete ? 'Delete product image?' : 'Replace product image?'}</h2>
      <p id="shop-review-image-detail">{reviewingDelete
        ? <>Delete {review.label} from {product.name}? {product.images.length > 1 && review.id === product.images[0].id
            ? 'The next image will become primary.' : 'This action is permanent.'}</>
        : <>Replace {review.label} for {product.name}? The replacement will keep the same position.</>}</p>
      {review.action === 'replace' && <div className={shop.replacementPreview}>
        <ImagePreview file={review.file} /><span>{review.file.name}</span>
      </div>}
      {reviewError && <p role="alert" className={styles.error}>{authErrorMessage(reviewError, reviewError.message)}</p>}
      <div className={shop.formActions}>
        <button ref={cancelReview} className={actions.secondary} type="button" disabled={busy} onClick={closeReview}>Cancel</button>
        {review.action === 'delete'
          ? <button className={shop.confirmDelete} type="button" disabled={pending}
              onClick={() => remove.mutate(review.id)}>{remove.isPending ? 'Deleting…' : 'Delete image'}</button>
          : <button className={actions.primary} type="button" disabled={pending} onClick={() => {
              order.reset()
              upload.mutate({ batch: [{ file: review.file, id: review.id }], replaceId: review.id })
            }}>{upload.isPending ? 'Replacing…' : 'Replace image'}</button>}
      </div>
    </dialog>, document.body)}
    <UpdateFeedback pending={order.isPending} success={order.isSuccess} error={order.error} />
  </>
}

const discardProduct = 'Discard unsaved product changes?'

type ProductSave = Parameters<typeof saveProduct>[0]
type Publication = Pick<ProductSave, 'name' | 'slug' | 'priceCents'> & { id: string; updated: boolean }

function PublicationSuccess({ product, close, back }: { product: Publication; close: () => void; back: () => void }) {
  const backButton = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, backButton)
  const stock = useQuery({
    queryKey: [...adminShopKey, 'inventory', product.id, 1],
    queryFn: ({ signal }) => getInventory(product.id, 1, signal),
  })

  return createPortal(<dialog ref={dialog} className={`${shop.dialog} ${shop.publicationSuccess}`}
    aria-labelledby="shop-publication-success" onCancel={(event) => { event.preventDefault(); close() }}>
    <span className={shop.publicationCheck}><CircleCheck size={26} aria-hidden="true" /></span>
    <h2 id="shop-publication-success">{product.updated ? 'Product updated successfully!' : 'Product published successfully!'}</h2>
    <p className={shop.publishedName}>{product.name}</p>
    <dl className={shop.publicationSummary}>
      <div><dt>Price</dt><dd>{dollars.format(product.priceCents / 100)}</dd></div>
      <div><dt>Available stock</dt><dd aria-live="polite">
        {stock.isFetching ? 'Checking…' : stock.isError ? 'Unavailable' : stock.data?.available.toLocaleString('en-US')}
      </dd></div>
      <div><dt>Status</dt><dd><StatusBadge status="ACTIVE" /></dd></div>
    </dl>
    {stock.isError && <p className={shop.muted}>Could not load available stock.{' '}
      <button type="button" className={actions.secondary} onClick={() => void stock.refetch()}>Retry stock check</button></p>}
    <div className={shop.formActions}>
      <button ref={backButton} type="button" className={actions.secondary} onClick={back}>Back to products</button>
      <Link className={`${actions.primary} ${shop.publicProductLink}`} to={`/shop/${encodeURIComponent(product.slug)}`}
        target="_blank" rel="noopener noreferrer" aria-label="View product (opens in a new tab)">
        View product <ExternalLink size={15} aria-hidden="true" />
      </Link>
    </div>
  </dialog>, document.body)
}

type DeleteTarget = Pick<AdminProduct, 'id' | 'name' | 'status'>

function DeleteProductDialog({ product, discardEdits, returnFocus, close, saved }: {
  product: DeleteTarget; discardEdits: boolean; returnFocus: React.RefObject<HTMLButtonElement | null>
  close: () => void; saved: (operation: 'delete' | 'archive') => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const inFlight = useRef(false)
  const dialog = useModalDialog(true, cancel, returnFocus)
  const [blocked, setBlocked] = useState('')
  const current = useQuery({
    queryKey: detailKey(product.id),
    queryFn: ({ signal }) => getAdminProduct(product.id, signal),
    enabled: Boolean(blocked),
  })
  const alreadyArchived = (current.data?.status ?? product.status) === 'ARCHIVED'
  const checkingStatus = Boolean(blocked) && current.isFetching
  const explanation = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (blocked) explanation.current?.focus({ preventScroll: true })
  }, [blocked])
  const mutation = useMutation({
    mutationFn: (operation: 'delete' | 'archive') => operation === 'delete' ? deleteProduct(product.id) : archiveProduct(product.id),
    onError: (error, operation) => {
      if (operation === 'delete' && isAxiosError<ApiErrorResponse>(error) && error.response?.data?.error?.code === 'PRODUCT_DELETE_BLOCKED') {
        setBlocked(authErrorMessage(error, 'This product has records that must be kept.'))
      }
    },
    onSuccess: (_result, operation) => saved(operation),
    onSettled: () => { inFlight.current = false },
  })
  const archiving = mutation.isPending && mutation.variables === 'archive'

  function act(operation: 'delete' | 'archive') {
    if (inFlight.current) return
    inFlight.current = true
    mutation.mutate(operation)
  }

  return createPortal(<dialog ref={dialog} className={`${shop.dialog} ${shop.deleteProductDialog}`} aria-labelledby="shop-delete-product"
    aria-describedby="shop-delete-product-description" onCancel={(event) => {
      event.preventDefault()
      if (!inFlight.current) close()
    }}>
    <h2 id="shop-delete-product">{blocked ? 'Product cannot be deleted' : 'Delete product?'}</h2>
    <p id="shop-delete-product-description"><strong>{product.name}</strong>{blocked ? null : <> will be permanently deleted from the shop.
      Its images and current cart entries will be removed. This action cannot be undone.
      {discardEdits && ' Unsaved edits to this product will be discarded.'}</>}</p>
    {blocked && <div className={shop.archiveExplanation} ref={explanation} tabIndex={-1} role="status">
      <Archive size={19} aria-hidden="true" />
      <div>
        <p>{blocked}</p>
        <p>{checkingStatus && !current.data ? 'Checking the current product status…' : alreadyArchived
          ? 'This product is already archived and hidden from the public shop. You can restore it from the product editor.'
          : 'Archiving hides it from the public shop and keeps its records. You can restore it later.'}</p>
        {current.isError && alreadyArchived && <button className={actions.secondary} type="button"
          onClick={() => void current.refetch()}>Check status again</button>}
      </div>
    </div>}
    {mutation.isError && (!blocked || mutation.variables === 'archive') && <p role="alert" className={styles.error}>
      {authErrorMessage(mutation.error, mutation.variables === 'archive' ? 'Could not archive the product. Try again.' : 'Could not delete the product. Try again.')}
    </p>}
    {mutation.isPending && <p role="status" className={shop.muted}>{archiving ? 'Archiving product…' : 'Deleting product…'}</p>}
    <div className={shop.formActions}>
      <button type="button" ref={cancel} className={actions.secondary} disabled={mutation.isPending}
        onClick={close}>{blocked && alreadyArchived ? 'Close' : 'Cancel'}</button>
      {blocked ? !alreadyArchived && <button type="button" className={`${actions.primary} ${shop.archiveAction}`}
        disabled={mutation.isPending || checkingStatus} onClick={() => act('archive')}>
        <Archive size={16} aria-hidden="true" /> {archiving ? 'Archiving…' : 'Archive Product'}
      </button>
        : <button type="button" className={shop.confirmDelete} disabled={mutation.isPending}
          onClick={() => act('delete')}>{mutation.isPending ? 'Deleting…' : 'Delete Product'}</button>}
    </div>
  </dialog>, document.body)
}

function ProductForm({ product, categories, saved, cancel, adjust, requestDelete, guard }: {
  product?: AdminProduct; categories: ProductCategory[]; saved: (id: string, payload: ProductSave, updated: boolean) => void
  cancel: () => void; adjust: () => void; requestDelete: (product: DeleteTarget, trigger: HTMLButtonElement) => void; guard: React.RefObject<{ dirty: boolean; busy: boolean }>
}) {
  const refresh = useRefreshShop()
  const [dirty, setDirty] = useState(false)
  const [images, setImages] = useState({ dirty: false, busy: false })
  const [error, setError] = useState('')
  const [review, setReview] = useState<ProductSave>()
  const submitting = useRef(false)
  const cancelReview = useRef<HTMLButtonElement>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(!!review, cancelReview, reviewButton)
  const advanced = useRef<HTMLDetailsElement>(null)
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: (payload: ProductSave) => saveProduct(payload, product?.id),
    onSuccess: ({ id }, payload) => {
      setReview(undefined)
      setDirty(false)
      guard.current = { dirty: images.dirty, busy: false }
      saved(id, payload, product?.status === 'ACTIVE')
      void refresh()
    },
    onError: (failure) => {
      if (product && isAxiosError<ApiErrorResponse>(failure) && failure.response?.data?.error?.code === 'STOCK_CHANGED') {
        void client.invalidateQueries({ queryKey: detailKey(product.id) })
      }
    },
    onSettled: () => { submitting.current = false },
  })
  const stockChanged = isAxiosError<ApiErrorResponse>(mutation.error) && mutation.error.response?.data?.error?.code === 'STOCK_CHANGED'
  const publishing = review?.status === 'ACTIVE'

  function save(payload: ProductSave) {
    if (submitting.current || images.busy) return
    submitting.current = true
    guard.current = { ...guard.current, busy: true }
    mutation.mutate(payload)
  }

  function closeReview() {
    if (submitting.current) return
    mutation.reset()
    setReview(undefined)
  }
  const busy = mutation.isPending || images.busy
  const unsaved = dirty || images.dirty
  useEffect(() => {
    guard.current = { dirty: unsaved, busy }
    return () => { guard.current = { dirty: false, busy: false } }
  }, [busy, guard, unsaved])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || review || !categories.length) return
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    if (submitter instanceof HTMLButtonElement && submitter.value === 'implicit') return
    const status = submitter instanceof HTMLButtonElement && (submitter.value === 'ACTIVE' || submitter.value === 'ARCHIVED')
      ? submitter.value : 'DRAFT'
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const name = value('name')
    const sku = value('sku')
    const slug = value('slug') || (!product ? (name || sku).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '')
    const taxCode = value('stripeTaxCode')
    const displayOrder = Number(value('displayOrder'))
    const priceCents = priceInCents(value('price'))
    const comparisonCents = value('comparison') ? priceInCents(value('comparison')) : null
    setError('')
    mutation.reset()
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || (taxCode && !/^txcd_(?!00000000)[0-9]{8}$/.test(taxCode))
        || !Number.isInteger(displayOrder) || displayOrder < 0 || displayOrder > 1_000_000) {
      if (advanced.current) advanced.current.open = true
      setError('Check Advanced Settings. Use a valid URL slug, Stripe Tax code, and display order from 0 to 1,000,000.')
      return
    }
    if (!Number.isSafeInteger(priceCents) || priceCents > 10_000_000 ||
        (comparisonCents !== null && (!Number.isSafeInteger(comparisonCents) || comparisonCents > 10_000_000 || comparisonCents <= priceCents))) {
      setError('Enter dollar prices up to $100,000 with at most two decimal places. The comparison price must be higher than the regular price.')
      return
    }
    if (status === 'ACTIVE' && images.dirty) {
      setError('Upload or remove pending images before publishing.')
      return
    }
    const payload: Parameters<typeof saveProduct>[0] = {
      name, sku, slug, stripeTaxCode: taxCode || null, brand: value('brand'), categoryId: value('categoryId'),
      size: value('size'), summary: value('summary'), description: value('description'), ingredients: value('ingredients'),
      usage: value('usage'), precautions: value('precautions'), priceCents, comparisonCents,
      stock: product?.stock ?? Number(value('stock')), expectedStockVersion: product?.stockVersion,
      stockReason: value('stockReason') || undefined, lowStockThreshold: Number(value('lowStockThreshold')),
      status, featured: form.has('featured'), displayOrder,
    }
    if (status === 'ACTIVE' || product?.status === 'ACTIVE') {
      reviewButton.current = submitter instanceof HTMLButtonElement ? submitter : null
      setReview(payload)
    } else save(payload)
  }

  return <>
    <header className={heading.header}><div><h2>{product ? `Edit ${product.name}` : 'Add Product'}</h2>
      {product && <p><StatusBadge status={product.status} /></p>}</div>
      {product && <button type="button" className={actions.secondary} disabled={busy}
        onClick={(event) => requestDelete(product, event.currentTarget)}><Trash2 size={16} aria-hidden="true" /> Delete Product</button>}
    </header>
    <form className={`${shop.stack} ${shop.controls}`} onSubmit={submit} onChange={(event) => {
      if (!(event.target instanceof HTMLInputElement && event.target.type === 'file')) setDirty(true)
    }}>
      <button hidden type="submit" value="implicit" />
      <fieldset className={shop.editorFields} disabled={busy}>
        <section className={shop.card}>
          <h3>General Information</h3>
          <div className={shop.fieldGrid}>
            <label>Product name<input name="name" required maxLength={120} defaultValue={product?.name} /></label>
            <label>Brand<input name="brand" required maxLength={120} defaultValue={product?.brand} /></label>
            <label>Product category<select name="categoryId" required defaultValue={product?.categoryId ?? ''}>
              <option value="" disabled>Choose a category</option>
              {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <label>Size or volume<input name="size" maxLength={120} defaultValue={product?.size} /></label>
            <label>SKU<input name="sku" required maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]*" defaultValue={product?.sku} /></label>
          </div>
          <Categories categories={categories} createOnly />
          <AssistedTextarea compact scope={{ context: 'product', id: product?.id }} label="Short description" name="summary" rows={2}
            maxLength={500} defaultValue={product?.summary} onEdit={() => setDirty(true)} />
        </section>
        <section className={shop.card}>
          <h3>Product Images</h3>
          {product ? <ProductImages product={product} disabled={mutation.isPending} report={setImages} />
            : <p className={shop.muted}>Save this product as a draft to add images.</p>}
        </section>
        <section className={shop.card}>
          <h3>Pricing</h3>
          <div className={shop.fieldGrid}>
            <label>Price (USD)<input name="price" inputMode="decimal" placeholder="0.00" required maxLength={12}
              defaultValue={product ? (product.priceCents / 100).toFixed(2) : ''} /></label>
            <label>Comparison price (USD)<input name="comparison" inputMode="decimal" placeholder="Optional" maxLength={12}
              defaultValue={product?.comparisonCents == null ? '' : (product.comparisonCents / 100).toFixed(2)} /></label>
          </div>
        </section>
        <section className={shop.card}>
          <h3>Inventory</h3>
          <div className={shop.fieldGrid}>
            {product ? <div><p>Current stock <strong>{product.stock}</strong></p>
              <button type="button" className={actions.secondary} onClick={adjust}>Adjust stock in Inventory</button></div> : <>
              <label>Stock quantity<input name="stock" type="number" min={0} max={1000000} required defaultValue={0} /></label>
              <label>Opening stock reason<input name="stockReason" maxLength={250} placeholder="Opening stock" /></label>
            </>}
            <label>Low-stock threshold<input name="lowStockThreshold" type="number" min={0} max={1000000} required defaultValue={product?.lowStockThreshold ?? 0} /></label>
          </div>
        </section>
        <section className={shop.card}>
          <h3>Product Details</h3>
          <AssistedTextarea compact scope={{ context: 'product', id: product?.id }} label="Full description" name="description" rows={3}
            maxLength={5000} defaultValue={product?.description} onEdit={() => setDirty(true)} />
          <div className={shop.fieldGrid}>
            <label>Ingredients<textarea name="ingredients" rows={3} maxLength={5000} defaultValue={product?.ingredients} /></label>
            <label>Usage instructions<textarea name="usage" rows={3} maxLength={5000} defaultValue={product?.usage} /></label>
            <label>Precautions<textarea name="precautions" rows={3} maxLength={5000} defaultValue={product?.precautions} /></label>
          </div>
        </section>
        <details className={`${shop.card} ${shop.advanced}`} ref={advanced}>
          <summary>Advanced Settings <ChevronDown size={18} aria-hidden="true" /></summary>
          <div className={shop.fieldGrid}>
            <label>URL slug<input name="slug" maxLength={120} placeholder="Generated from the product name" defaultValue={product?.slug} /></label>
            <label>Stripe Tax code override<input name="stripeTaxCode" maxLength={13} placeholder="Use the store default" defaultValue={product?.stripeTaxCode ?? ''} /></label>
            <label>Display order<input name="displayOrder" type="number" defaultValue={product?.displayOrder ?? 0} /></label>
            <label className={editor.check}><input type="checkbox" name="featured" defaultChecked={product?.featured} /> Featured product</label>
          </div>
          {product && <button type="submit" className={actions.secondary} value="ARCHIVED">{product.status === 'ARCHIVED' ? 'Save as archived' : 'Archive product'}</button>}
        </details>
      </fieldset>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!review && <UpdateFeedback pending={mutation.isPending} success={false} error={mutation.error} />}
      <div className={`${shop.card} ${shop.editorActions}`}>
        <button type="button" className={actions.secondary} disabled={busy} onClick={cancel}>Cancel</button>
        <button type="submit" className={actions.secondary} value="DRAFT" disabled={busy || !categories.length}>Save Draft</button>
        <button type="submit" className={actions.primary} value="ACTIVE" disabled={busy || !categories.length}>
          {product?.status === 'ACTIVE' ? 'Publish Changes' : product?.status === 'ARCHIVED' ? 'Restore Product' : 'Publish Product'}
        </button>
      </div>
    </form>
    {review && createPortal(<dialog ref={dialog} className={shop.dialog} aria-labelledby="shop-publish-title"
      aria-describedby="shop-publish-detail" onCancel={(event) => { event.preventDefault(); closeReview() }}>
      <h2 id="shop-publish-title">{publishing ? 'Confirm publication' : 'Remove from the shop?'}</h2>
      <p id="shop-publish-detail">{publishing ? <>Publish <strong>{review.name}</strong> at {dollars.format(review.priceCents / 100)} in the public shop?</>
        : <>Saving <strong>{review.name}</strong> as {review.status === 'DRAFT' ? 'a draft' : 'archived'} removes it from the public shop.</>}</p>
      {mutation.isPending && <p className={shop.muted} role="status">{publishing ? 'Publishing…' : 'Saving…'}</p>}
      {mutation.error && <p className={styles.error} role="alert">{stockChanged
        ? 'Inventory changed while you were editing. Choose Keep editing, then confirm again using the refreshed stock.'
        : authErrorMessage(mutation.error, publishing ? 'Could not publish this product. Please try again.' : 'Could not save this product. Please try again.')}</p>}
      <div className={shop.formActions}>
        <button type="button" ref={cancelReview} className={actions.secondary} disabled={mutation.isPending}
          onClick={closeReview}>Keep editing</button>
        <button type="button" className={actions.primary} disabled={mutation.isPending || stockChanged} onClick={() => save(review)}>
          {mutation.isPending ? (publishing ? 'Publishing…' : 'Saving…')
            : mutation.isError ? (publishing ? 'Retry publication' : 'Retry')
            : publishing ? 'Confirm and publish' : 'Confirm status change'}
        </button>
      </div>
    </dialog>, document.body)}
  </>
}

function Inventory({ product }: { product: AdminProduct }) {
  const [page, setPage] = useState(1)
  const refresh = useRefreshShop()
  const client = useQueryClient()
  const inventory = useQuery({
    queryKey: [...adminShopKey, 'inventory', product.id, page],
    queryFn: ({ signal }) => getInventory(product.id, page, signal),
  })
  const update = useMutation({
    mutationFn: ({ delta, reason }: { delta: number; reason: string }) => adjustInventory(product.id, delta, reason),
    onSuccess: async () => {
      setPage(1)
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['cart'] })])
    },
  })
  return <section className={shop.card} aria-label="Inventory management">
    <h2>{product.name}</h2>
    <dl className={shop.stockSummary}>
      <div><dt>Physical stock</dt><dd>{inventory.data?.stock ?? product.stock}</dd></div>
      <div><dt>Low-stock threshold</dt><dd>{product.lowStockThreshold}</dd></div>
      {inventory.data && <>
        <div><dt>Reserved</dt><dd>{inventory.data.reserved}</dd></div>
        <div><dt>Available</dt><dd>{inventory.data.available}</dd></div>
      </>}
    </dl>
    <form className={`${editor.form} ${shop.controls}`} key={update.isSuccess ? update.submittedAt : 'current'} onSubmit={(event) => {
      event.preventDefault()
      if (update.isPending) return
      const form = new FormData(event.currentTarget)
      const direction = form.get('direction') === 'decrease' ? -1 : 1
      update.mutate({ delta: Number(form.get('quantity')) * direction, reason: String(form.get('reason')) })
    }}>
      <fieldset className={editor.fields} disabled={update.isPending}>
        <label>Adjustment<select name="direction"><option value="increase">Increase stock</option><option value="decrease">Decrease stock</option></select></label>
        <label>Quantity to adjust<input name="quantity" type="number" min={1} max={1000000} required /></label>
        <label>Reason<input name="reason" required maxLength={250} /></label>
      </fieldset>
      <div><button type="submit" className={actions.primary} disabled={update.isPending}>Adjust stock</button></div>
      <UpdateFeedback pending={update.isPending} error={update.error} success={false} />
    </form>
    {update.isSuccess && <p className={shop.success} role="status">Stock adjusted.</p>}
    <h3>Movement history</h3>
    <AdminFeedback loading={inventory.isPending} error={inventory.error} retry={() => void inventory.refetch()} />
    {inventory.data?.items.length === 0 && <p>No inventory movements recorded.</p>}
    {!!inventory.data?.items.length && <div className={shop.movementTable} tabIndex={0} role="region" aria-label="Stock movements"><table>
      <thead><tr><th scope="col">Date</th><th scope="col">Previous</th><th scope="col">New</th><th scope="col">Change</th><th scope="col">Reason</th></tr></thead>
      <tbody>{inventory.data.items.map((item) => <tr key={item.id}>
        <td>{displayReceived(item.createdAt)}</td><td>{item.previousStock}</td><td>{item.newStock}</td>
        <td>{item.quantityDelta > 0 ? '+' : ''}{item.quantityDelta}</td><td>{item.reason}</td>
      </tr>)}</tbody>
    </table></div>}
    {inventory.data && inventory.data.total > shopPageSize && <ShopPagination page={page} total={inventory.data.total} onPage={setPage} />}
  </section>
}

function Categories({ categories, createOnly = false }: { categories: ProductCategory[]; createOnly?: boolean }) {
  const [editing, setEditing] = useState<ProductCategory | null>()
  const [notice, setNotice] = useState('')
  const refresh = useRefreshShop()
  const nameInput = useRef<HTMLInputElement>(null)
  const returnFocus = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(editing !== undefined, nameInput, returnFocus)
  const change = useMutation({
    mutationFn: ({ name, id }: { name: string; id: string }) => saveProductCategory(name, id),
    onSuccess: async (_response, { id }) => {
      await refresh()
      setNotice(id ? 'Category updated.' : 'Category created.')
      setEditing(undefined)
    },
  })

  function open(item: ProductCategory | null, trigger: HTMLButtonElement) {
    returnFocus.current = trigger
    setNotice('')
    change.reset()
    setEditing(item)
  }

  if (createOnly && categories.length && editing === undefined && !notice) return null
  return <section className={createOnly ? shop.categoryPrompt : shop.card}>
    {(!createOnly || !categories.length) && <header className={heading.header}>
      {createOnly ? <p>Create a category before saving this product.</p> : <h2>Categories</h2>}
      <button type="button" className={actions.primary} onClick={(event) => open(null, event.currentTarget)}>
        <Plus size={17} aria-hidden="true" /> Add Category
      </button>
    </header>}
    {notice && <p className={shop.success} role="status">{notice}</p>}
    {!createOnly && (categories.length ? <ul className={shop.categories}>
      {categories.map((item) => <li key={item.id}>
        <Tags size={18} aria-hidden="true" /><strong>{item.name}</strong>
        <button type="button" className={actions.secondary} aria-label={`Edit category ${item.name}`}
          onClick={(event) => open(item, event.currentTarget)}>Edit</button>
      </li>)}
    </ul> : <div className={shop.empty}><Tags size={25} aria-hidden="true" /><h3>No categories yet</h3>
      <p>Add a category to organize products in the shop.</p></div>)}
    {editing !== undefined && createPortal(<dialog ref={dialog} className={`${shop.dialog} ${shop.controls}`} aria-labelledby="shop-category-title" onCancel={(event) => {
      event.preventDefault()
      if (!change.isPending) setEditing(undefined)
    }}>
      <h2 id="shop-category-title">{editing ? 'Edit Category' : 'Add Category'}</h2>
      <form className={editor.form} onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!change.isPending) change.mutate({ name: String(new FormData(event.currentTarget).get('name')), id: editing?.id ?? '' })
      }}>
        <label>Category name<input ref={nameInput} required name="name" maxLength={120} defaultValue={editing?.name} disabled={change.isPending} /></label>
        {change.error && <p className={styles.error} role="alert">{authErrorMessage(change.error, 'Could not save the category.')}</p>}
        <div className={shop.formActions}>
          <button type="button" className={actions.secondary} disabled={change.isPending} onClick={() => setEditing(undefined)}>Cancel</button>
          <button type="submit" className={actions.primary} disabled={change.isPending}>{change.isPending ? 'Saving…' : 'Save category'}</button>
        </div>
      </form>
    </dialog>, document.body)}
  </section>
}

const emptyFilters = { search: '', categoryId: '', status: '', stock: '', page: 1 }
const tabs = ['Products', 'Categories', 'Inventory'] as const

function StockBadge({ product }: { product: AdminProduct }) {
  return <StatusBadge status={product.stock === 0 ? 'OUT_OF_STOCK' : product.stock <= product.lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK'} />
}

function ProductIdentity({ product, showCategory }: { product: AdminProduct; showCategory: boolean }) {
  const image = product.images[0]
  return <div className={shop.identity}>
    <span className={shop.thumbnail}>{image
      ? <img src={productImageUrl(image, true)} alt="" loading="lazy" />
      : <Package size={19} aria-hidden="true" />}</span>
    <span><strong>{product.name}</strong>
      <small>{product.brand} · {product.sku}{showCategory && <> · {product.category.name}</>}</small>
    </span>
  </div>
}

function Catalog({ categories, inventory, select, add, requestDelete }: {
  categories: ProductCategory[]; inventory: boolean; select: (id: string) => void; add: () => void
  requestDelete: (product: DeleteTarget, trigger: HTMLButtonElement) => void
}) {
  const [paramsFromUrl] = useSearchParams()
  const [filters, setFilters] = useState(() => ({
    ...emptyFilters,
    status: paramsFromUrl.get('status') === 'ACTIVE' ? 'ACTIVE' : '',
    stock: paramsFromUrl.get('stock') === 'low' ? 'low' : '',
  }))
  const params = { ...filters, search: filters.search.trim() || undefined, categoryId: filters.categoryId || undefined,
    status: filters.status || undefined, stock: filters.stock || undefined }
  const list = useQuery({ queryKey: [...adminShopKey, 'list', params], queryFn: ({ signal }) => getAdminProducts(params, signal) })
  const total = list.data?.total
  useEffect(() => {
    if (total === undefined) return
    const lastPage = Math.max(1, Math.ceil(total / shopPageSize))
    if (filters.page > lastPage) setFilters((current) => ({ ...current, page: lastPage }))
  }, [filters.page, total])
  const stats = list.data?.stats
  const filtered = Boolean(params.search || params.categoryId || params.status || params.stock)
  const editFilter = (field: 'search' | 'categoryId' | 'status' | 'stock', value: string) => {
    setFilters((current) => ({ ...current, [field]: value, page: 1 }))
  }
  const addProduct = <button type="button" className={actions.primary} onClick={add}><Plus size={17} aria-hidden="true" /> Add Product</button>

  return <div className={shop.stack}>
    {!inventory && <WorkspaceMetrics label="Product totals" items={[
      { label: 'Total products', value: stats?.all, icon: Package },
      { label: 'Active products', value: stats?.active, icon: CircleCheck, category: 'confirmed' },
      { label: 'Low stock', value: stats?.low, icon: TriangleAlert, category: 'pending' },
      { label: 'Out of stock', value: stats?.out, icon: PackageOpen, category: 'cancelled' },
    ]} />}
    <section className={shop.card}>
      <header className={heading.header}>
        <div><h2>{inventory ? 'Inventory' : 'Products'}</h2>
          {inventory && <p>Review stock levels and record adjustments with a reason.</p>}
        </div>
        {!inventory && addProduct}
      </header>
      <div className={`${shop.toolbar} ${shop.controls}`}>
        <label className={shop.search}>Search products<span><Search size={17} aria-hidden="true" />
          <input type="search" maxLength={120} placeholder="Name, brand, or SKU" value={filters.search} onChange={(event) => editFilter('search', event.target.value)} />
        </span></label>
        <label>Category<select value={filters.categoryId} onChange={(event) => editFilter('categoryId', event.target.value)}>
          <option value="">All categories</option>{categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Status<select value={filters.status} onChange={(event) => editFilter('status', event.target.value)}>
          <option value="">All statuses</option>{statusOptions.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
        </select></label>
        <label>Stock<select value={filters.stock} onChange={(event) => editFilter('stock', event.target.value)}>
          <option value="">Any stock</option><option value="in">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option>
        </select></label>
        {filtered && <button type="button" className={actions.secondary} onClick={() => setFilters(emptyFilters)}>Clear filters</button>}
      </div>
      <AdminFeedback loading={list.isPending} error={list.error} retry={() => void list.refetch()} />
      {list.data?.items.length === 0 && <div className={shop.empty}>
        <PackageOpen size={27} aria-hidden="true" />
        <h3>{filtered ? 'No matching products' : 'No products yet'}</h3>
        <p>{filtered ? 'Clear or adjust your filters to find a product.' : 'Add a product to start building the shop catalog.'}</p>
        {addProduct}
      </div>}
      {!!list.data?.items.length && <table className={inventory ? shop.catalog : `${shop.catalog} ${shop.productCatalog}`} aria-label={inventory ? 'Inventory' : 'Products'} role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">Product</th>{inventory && <th scope="col">Category</th>}
          <th scope="col">{inventory ? 'Low-stock threshold' : 'Price'}</th><th scope="col">Stock</th>
          <th scope="col">{inventory ? 'Stock status' : 'Status'}</th><th scope="col">Actions</th>
        </tr></thead>
        <tbody role="rowgroup">{list.data.items.map((item) => <tr key={item.id} role="row">
          <th scope="row" role="rowheader"><ProductIdentity product={item} showCategory={!inventory} /></th>
          {inventory && <td role="cell"><span className={shop.mobileLabel} aria-hidden="true">Category</span>{item.category.name}</td>}
          <td role="cell"><span className={shop.mobileLabel} aria-hidden="true">{inventory ? 'Low-stock threshold' : 'Price'}</span>
            {inventory ? item.lowStockThreshold : dollars.format(item.priceCents / 100)}</td>
          <td role="cell"><span className={shop.mobileLabel} aria-hidden="true">Stock</span>{item.stock}</td>
          <td role="cell"><span className={shop.mobileLabel} aria-hidden="true">{inventory ? 'Stock status' : 'Status'}</span>
            <span className={shop.badges}>
              {!inventory && <StatusBadge status={item.status} />}
              {(inventory || item.stock === 0 || item.stock <= item.lowStockThreshold) && <StockBadge product={item} />}
            </span>
          </td>
          <td role="cell" className={shop.rowActions}>
            {inventory ? <button className={actions.secondary} type="button" aria-label={`Adjust stock for ${item.name}`} onClick={() => select(item.id)}>
              <Box size={16} aria-hidden="true" /> Adjust stock
            </button> : <div className={shop.catalogActions}>
              <IconAction icon={Pencil} label={`Edit ${item.name}`} tooltip="Edit product" onClick={() => select(item.id)} />
              <IconAction icon={Trash2} label={`Delete product ${item.name}`} tooltip="Delete product" danger
                onClick={(event) => requestDelete(item, event.currentTarget)} />
            </div>}
          </td>
        </tr>)}</tbody>
      </table>}
      {list.data && list.data.total > shopPageSize && <ShopPagination page={filters.page} total={list.data.total}
        onPage={(page) => setFilters((current) => ({ ...current, page }))} />}
    </section>
  </div>
}

export function AdminShop() {
  const refresh = useRefreshShop()
  const client = useQueryClient()
  const [deleting, setDeleting] = useState<DeleteTarget>()
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const [tab, setTab] = useState<typeof tabs[number]>('Products')
  const [publication, setPublication] = useState<Publication>()
  const [params] = useSearchParams()
  const [selected, setSelected] = useState<string | undefined>(params.get('action') === 'add' ? '' : undefined)
  const [notice, setNotice] = useState('')
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const editorHeading = useRef<HTMLDivElement>(null)
  const activeTab = useRef<HTMLButtonElement>(null)
  const categories = useQuery({ queryKey: [...adminShopKey, 'categories'], queryFn: ({ signal }) => getProductCategories(true, signal) })
  const product = useQuery({ queryKey: detailKey(selected ?? ''), queryFn: ({ signal }) => getAdminProduct(selected ?? '', signal), enabled: !!selected })
  const guard = useRef({ dirty: false, busy: false })
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (guard.current.dirty || guard.current.busy) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search))

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (!guard.current.busy && window.confirm(discardProduct)) blocker.proceed()
    else blocker.reset()
  }, [blocker])

  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!guard.current.dirty && !guard.current.busy) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [])

  function canLeave() {
    return !guard.current.busy && (!guard.current.dirty || window.confirm(discardProduct))
  }
  function requestDelete(product: DeleteTarget, trigger: HTMLButtonElement) {
    if (guard.current.busy) return
    deleteTrigger.current = trigger
    setDeleting(product)
    setNotice('')
  }

  function open(id: string, nextTab = tab) {
    if (!canLeave()) return
    setNotice('')
    setTab(nextTab)
    setSelected(id)
    requestAnimationFrame(() => editorHeading.current?.focus())
  }
  function showTab(next: typeof tab) {
    if (!canLeave()) return
    setTab(next)
    setSelected(undefined)
    setNotice('')
  }
  return <div className={`${shop.page} ${shop.stack}`}>
    <header className={heading.header}><div><h1>Shop</h1><p>Manage your product catalog, categories, and inventory.</p></div></header>
    <div className={`${filtersStyle.filters} ${shop.tabs}`} role="group" aria-label="Shop sections">
      {tabs.map((value) => <button key={value} type="button" ref={value === tab ? activeTab : undefined}
        aria-pressed={value === tab} onClick={() => { if (value !== tab) showTab(value) }}>{value}</button>)}
    </div>
    {notice && selected === undefined && <p ref={noticeRef} tabIndex={-1} className={shop.success} role="status">{notice}</p>}
    <AdminFeedback loading={categories.isPending} error={categories.error} retry={() => void categories.refetch()} />
    {tab === 'Categories' && categories.data && <Categories categories={categories.data} />}
    {tab !== 'Categories' && categories.data && <>
      <div hidden={selected !== undefined}>
        <Catalog key={tab} categories={categories.data} inventory={tab === 'Inventory'} select={(id) => open(id)} add={() => open('', 'Products')} requestDelete={requestDelete} />
      </div>
      {selected !== undefined && <div className={shop.stack} ref={editorHeading} tabIndex={-1}>
        <button type="button" className={actions.secondary} onClick={() => {
          showTab(tab)
          requestAnimationFrame(() => activeTab.current?.focus())
        }}><ArrowLeft size={17} aria-hidden="true" /> {tab === 'Inventory' ? 'Back to inventory' : 'Back to products'}</button>
        {notice && <p ref={noticeRef} tabIndex={-1} className={shop.success} role="status">{notice}</p>}
        {selected && <AdminFeedback loading={product.isPending} error={product.error} retry={() => void product.refetch()} />}
        {tab === 'Inventory' ? product.data && <Inventory key={selected} product={product.data} />
          : (selected === '' || product.data) && <ProductForm key={selected} product={product.data} categories={categories.data}
            guard={guard} requestDelete={requestDelete} cancel={() => showTab('Products')} adjust={() => { if (selected) open(selected, 'Inventory') }}
            saved={(id, payload, updated) => {
              if (payload.status === 'ACTIVE') {
                const { name, slug, priceCents } = payload
                setNotice('')
                setPublication({ id, name, slug, priceCents, updated })
              } else setNotice(payload.status === 'ARCHIVED' ? 'Product archived.'
                : selected === '' ? 'Draft saved. You can now add images.' : 'Draft saved.')
              setSelected((current) => current === '' ? id : current)
            }} />}
      </div>}
    </>}
    {deleting && <DeleteProductDialog product={deleting} discardEdits={deleting.id === selected && guard.current.dirty}
      returnFocus={deleteTrigger} close={() => setDeleting(undefined)} saved={(operation) => {
        setDeleting(undefined)
        if (operation === 'delete') {
          if (selected === deleting.id) setSelected(undefined)
          setNotice(`${deleting.name} was deleted.`)
        } else setNotice('Product archived successfully!')
        requestAnimationFrame(() => noticeRef.current?.focus())
        void client.invalidateQueries({ queryKey: ['cart'] })
        void refresh()
      }} />}
    {publication && <PublicationSuccess product={publication} close={() => {
      setPublication(undefined)
      requestAnimationFrame(() => editorHeading.current?.focus())
    }} back={() => {
      setPublication(undefined)
      showTab('Products')
      requestAnimationFrame(() => activeTab.current?.focus())
    }} />}
  </div>
}
