import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useCart, useCartChange } from '../hooks/useCart'
import { authErrorMessage } from '../services/api/auth'
import type { CartChange, CartItem } from '../services/api/cart'
import { dollars, productImageUrl } from '../services/api/shop'
import shop from './Shop.module.scss'
import styles from './Cart.module.scss'

function CartLine({ item, busy, change }: { item: CartItem; busy: boolean; change: (change: CartChange) => void }) {
  const { productId, quantity, usableQuantity, name, brand, slug, image, unitPriceCents, totalCents, availability, priceChanged } = item
  const update = (quantity: number) => change({ kind: 'update', productId, quantity })
  return <li className={styles.line}>
    {image && <img className={styles.image} src={productImageUrl(image)} alt="" />}
    <div className={styles.item}>
      <h2>{slug ? <Link to={`/shop/${slug}`}>{name}</Link> : name}</h2>
      {brand && <p>{brand}</p>}
      {unitPriceCents !== null && <p>{dollars.format(unitPriceCents / 100)} each</p>}
      {priceChanged && <p className={styles.notice}>The price changed. The subtotal uses the current price.</p>}
      {availability === 'limited' && <p className={styles.notice}>Only {usableQuantity} of {quantity} requested items are available. <button type="button" disabled={busy} onClick={() => update(usableQuantity)}>Use available quantity</button></p>}
      {availability === 'unavailable' && <p className={styles.notice}>Currently unavailable. This item is excluded from the subtotal.</p>}
      <div className={styles.controls}>
        {availability === 'available' ? <form key={quantity} onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault()
          if (!busy) update(Number(new FormData(event.currentTarget).get('quantity')))
        }}>
          <button type="button" aria-label={`Decrease quantity of ${name}`} disabled={busy || quantity <= 1} onClick={() => update(quantity - 1)}>−</button>
          <label><span className={styles.visuallyHidden}>Quantity for {name}</span><input type="number" name="quantity" min={1} max={99} step={1} required defaultValue={quantity} disabled={busy} /></label>
          <button type="button" aria-label={`Increase quantity of ${name}`} disabled={busy || quantity >= 99} onClick={() => update(quantity + 1)}>+</button>
          <button type="submit" disabled={busy}>Update</button>
        </form> : <span>Quantity {quantity}</span>}
        <button type="button" disabled={busy} onClick={() => change({ kind: 'remove', productId })} aria-label={`Remove ${name} from cart`}>Remove</button>
      </div>
    </div>
    <strong className={styles.amount}>{dollars.format(totalCents / 100)}</strong>
  </li>
}

export function CartPage() {
  const cart = useCart()
  const mutation = useCartChange()
  const submitting = useRef(false)
  const [confirmClear, setConfirmClear] = useState(false)

  async function change(update: CartChange) {
    if (submitting.current || mutation.cartBusy) return
    submitting.current = true
    try {
      await mutation.mutateAsync(update)
      setConfirmClear(false)
    } catch { /* The mutation supplies feedback below. */ }
    finally { submitting.current = false }
  }

  return <main className={shop.page}><div className={shop.content}>
    <h1>Shopping cart</h1>
    <Link to="/shop" className={shop.back}>Continue shopping</Link>
    {cart.isPending && !cart.authFailed && <p role="status">Loading your cart…</p>}
    {(cart.isError || cart.authFailed) && <p role="alert">Your cart could not be loaded. <button type="button" onClick={() => {
      if (cart.authFailed) window.location.reload()
      else void cart.refetch()
    }}>Try again</button></p>}
    {mutation.isPending && <p role="status">Updating your cart…</p>}
    {mutation.isSuccess && <p role="status">Cart updated.</p>}
    {mutation.isError && <p role="alert">{authErrorMessage(mutation.error, 'Your cart could not be updated.')}</p>}
    {cart.data?.mergeAdjusted && <p role="status" className={styles.notice}>Your guest cart was merged. Some quantities were reduced or items removed because of current availability or cart limits.</p>}
    {cart.data?.items.length === 0 && <p>Your cart is empty.</p>}
    {!!cart.data?.items.length && <div className={styles.layout}>
      <section aria-label="Cart items">
        <ul className={styles.list}>{cart.data.items.map((item) => <CartLine key={item.productId} item={item} change={(update) => { void change(update) }} busy={mutation.cartBusy} />)}</ul>
        {confirmClear ? <div className={styles.confirm} role="group" aria-label="Confirm clearing your cart">
          <p>Remove every item from your cart?</p>
          <button type="button" disabled={mutation.cartBusy} onClick={() => void change({ kind: 'clear' })}>Yes, clear cart</button>
          <button type="button" disabled={mutation.cartBusy} onClick={() => setConfirmClear(false)}>Keep items</button>
        </div> : <button type="button" disabled={mutation.cartBusy} onClick={() => setConfirmClear(true)}>Clear cart</button>}
      </section>
      <aside className={styles.summary} aria-label="Order summary">
        <h2>Order summary</h2>
        <dl>
          <div><dt>Subtotal</dt><dd>{dollars.format(cart.data.subtotalCents / 100)}</dd></div>
          <div><dt>Shipping</dt><dd>Calculated at checkout</dd></div>
          <div><dt>Taxes</dt><dd>Calculated at checkout</dd></div>
        </dl>
        <Link to="/checkout">Proceed to Checkout</Link>
      </aside>
    </div>}
  </div></main>
}
