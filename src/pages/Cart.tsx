import { usePaymentPreview, useShopPreview } from '../context/ReleaseContext'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ImageOff, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { useCart, useCartChange } from '../hooks/useCart'
import { useModalDialog } from '../hooks/useModalDialog'
import { authErrorMessage } from '../services/api/auth'
import type { CartChange, CartItem } from '../services/api/cart'
import { dollars, getProduct, productImageUrl, publicShopKey } from '../services/api/shop'
import shop from './Shop.module.scss'
import styles from './Cart.module.scss'

type Target = { productId: string; quantity: number }
const money = (cents: number) => dollars.format(cents / 100)

function CartLine({ item, busy, target, adjust, change, error }: {
  item: CartItem
  error?: string
  busy: boolean
  target?: Target
  adjust: (item: CartItem, delta: number) => void
  change: (action: CartChange) => void
}) {
  const { productId, quantity, usableQuantity, name, brand, slug, image, unitPriceCents, totalCents, availability, priceChanged } = item
  const detail = useQuery({
    queryKey: [...publicShopKey, 'detail', slug],
    queryFn: ({ signal }) => getProduct(slug!, signal),
    enabled: !!slug, staleTime: 300_000, retry: false,
  })
  const size = detail.data?.product.size
  const editing = target?.productId === productId
  const shown = editing ? target.quantity : quantity
  const [broken, setBroken] = useState(false)
  return <li className={styles.line}>
    <div className={styles.image}>
      {image && !broken ? <img src={productImageUrl(image)} alt="" onError={() => setBroken(true)} /> : <ImageOff aria-label="Image unavailable" size={24} />}
    </div>
    <div className={styles.item}>
      {brand && <p className={styles.brand}>{brand}</p>}
      <h2>{slug ? <Link to={`/shop/${slug}`}>{name}</Link> : name}</h2>
      <p className={styles.meta}>{size}{size && unitPriceCents !== null && ' · '}{unitPriceCents !== null && money(unitPriceCents) + ' each'}</p>
    </div>
    <strong className={styles.amount}>{money(totalCents)}</strong>
    <div className={styles.controls}>
      {availability === 'available' ? <div className={styles.stepper} role="group" aria-label={`Quantity for ${name}`}>
        <button type="button" aria-label={`Decrease quantity of ${name}`} disabled={(busy && !editing) || shown <= 1} onClick={() => adjust(item, -1)}><Minus size={15} /></button>
        <output aria-label={`Quantity of ${name}`}>{shown}</output>
        <button type="button" aria-label={`Increase quantity of ${name}`} disabled={(busy && !editing) || shown >= 99} onClick={() => adjust(item, 1)}><Plus size={15} /></button>
      </div> : <span>Quantity {quantity}</span>}
      <button type="button" disabled={busy} onClick={() => change({ kind: 'remove', productId })} aria-label={`Remove ${name} from cart`}><Trash2 size={15} />Remove</button>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {priceChanged && <p className={styles.notice}>The price changed. Your subtotal reflects the current price.</p>}
    {availability === 'limited' && <p className={styles.notice}>Only {usableQuantity} available. <button type="button" disabled={busy} onClick={() => change({ kind: 'update', productId, quantity: usableQuantity })}>Use available quantity</button></p>}
    {availability === 'unavailable' && <p className={styles.notice}>This item is unavailable and excluded from your subtotal. Remove it to continue.</p>}
  </li>
}

export function CartPage() {
  const shopPreview = useShopPreview()
  const payments = usePaymentPreview()
  const cart = useCart()
  const mutation = useCartChange()
  const submitting = useRef(false)
  const desired = useRef<Target | undefined>(undefined)
  const [target, setTarget] = useState<Target>()
  const [confirmClear, setConfirmClear] = useState(false)
  const clear = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(confirmClear, cancel, clear)
  const busy = mutation.cartBusy || !!target
  const error = mutation.isError ? authErrorMessage(mutation.error, 'We couldn’t update your bag. Please try again.') : undefined
  const failedId = mutation.variables?.kind === 'update' ? mutation.variables.productId : undefined
  const blocked = cart.data?.items.some(item => item.availability !== 'available')

  async function change(action: CartChange) {
    if (submitting.current || mutation.cartBusy) return
    submitting.current = true
    try {
      // Serialize writes and collapse clicks during each request into one latest target.
      while (true) {
        const confirmed = await mutation.mutateAsync(action)
        const next = desired.current
        if (!next || action.kind !== 'update' || next.quantity === action.quantity) break
        const line = confirmed.items.find(item => item.productId === next.productId)
        if (line?.availability !== 'available' || line.quantity === next.quantity) break
        action = { kind: 'update', ...next }
      }
    } catch {
      // Dropping the local target restores the last server-confirmed quantity.
    } finally {
      desired.current = undefined
      setTarget(undefined)
      submitting.current = false
    }
  }

  function adjust(item: CartItem, delta: number) {
    const previous = desired.current
    if (previous ? previous.productId !== item.productId : submitting.current || mutation.cartBusy) return
    const quantity = (previous?.quantity ?? item.quantity) + delta
    if (quantity < 1 || quantity > 99) return
    const next = { productId: item.productId, quantity }
    desired.current = next
    setTarget(next)
    if (!previous) void change({ kind: 'update', ...next })
  }

  return <main className={`${shop.page} ${styles.bag}`}><div className={shop.content}>
    <Link to="/shop" className={styles.back}><ArrowLeft size={17} />Continue Shopping</Link>
    <h1>Shopping Bag</h1>
    {cart.isPending && !cart.authFailed && <p className={styles.panel} role="status">Loading your bag…</p>}
    {(cart.isError || cart.authFailed) && <p className={styles.error} role="alert">We couldn’t load your bag. <button type="button" onClick={() => {
      if (cart.authFailed) window.location.reload()
      else void cart.refetch()
    }}>Try again</button></p>}
    {error && !failedId && <p className={styles.error} role="alert">{error}</p>}
    {cart.data?.mergeAdjusted && <p role="status" className={styles.notice}>Your guest bag was merged. Some quantities were reduced or items removed because of current availability or cart limits.</p>}
    {cart.data?.items.length === 0 && <section className={styles.empty}>
      <ShoppingBag size={40} strokeWidth={1.3} /><h2>Your bag is empty</h2>
      <p>Explore the skincare collection to find your next daily essential.</p>
      <Link className={styles.primary} to="/shop">Shop Skincare<ArrowRight size={18} /></Link>
    </section>}
    {!!cart.data?.items.length && <div className={styles.layout}>
      <section aria-label="Cart items">
        <ul className={styles.list}>{cart.data.items.map(item => <CartLine key={item.productId} item={item} error={item.productId === failedId ? error : undefined} change={change} adjust={adjust} target={target} busy={busy} />)}</ul>
        <button ref={clear} type="button" disabled={busy} onClick={() => setConfirmClear(true)}><Trash2 size={16} />Clear Cart</button>
      </section>
      <aside className={styles.summary} aria-label="Order summary">
        <h2>Order Summary</h2>
        <dl><dt>Subtotal</dt><dd>{money(cart.data.subtotalCents)}</dd></dl>
        <p>{shopPreview && !payments ? 'Checkout is unavailable in this preview.' : 'Shipping and taxes are calculated at checkout.'}</p>
        {(shopPreview && !payments) || busy || blocked || cart.isError || cart.authFailed
          ? <button type="button" className={styles.primary} disabled>Proceed to Checkout</button>
          : <Link className={styles.primary} to="/checkout">Proceed to Checkout<ArrowRight size={18} /></Link>}
        <div role="status">{busy ? 'Updating your bag…' : blocked ? 'Resolve unavailable items or quantities to continue.' : ''}</div>
      </aside>
    </div>}
    {confirmClear && <dialog ref={dialog} className={styles.dialog} aria-labelledby="clear-title" onCancel={() => setConfirmClear(false)}>
      <h2 id="clear-title">Clear your bag?</h2>
      <p>This will remove all items from your shopping bag.</p>
      <div><button ref={cancel} type="button" onClick={() => setConfirmClear(false)}>Keep Items</button>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => { setConfirmClear(false); void change({ kind: 'clear' }) }}>Clear Cart</button></div>
    </dialog>}
  </div></main>
}
