import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OrderAddress, OrderAddressFields, addressFromForm } from '../components/OrderAddressFields'
import { useAuth } from '../context/AuthContext'
import { useCart } from '../hooks/useCart'
import { authErrorMessage } from '../services/api/auth'
import { cartKey } from '../services/api/cart'
import { checkoutKey, getCheckoutOptions, reviewCheckout, submitOrder, type CheckoutDraft, type Method } from '../services/api/orders'
import { getPendingPayment, redirectToStripe, saveGuestOrderCode, startHostedCheckout } from '../services/api/payments'
import { dollars } from '../services/api/shop'
import shop from './Shop.module.scss'
import styles from './Checkout.module.scss'

export function Checkout() {
  const { user } = useAuth()
  return <CheckoutForm key={user?.id ?? 'guest'} />
}
function CheckoutForm() {
  const { user, loading, failed } = useAuth()
  const cart = useCart()
  const client = useQueryClient()
  const navigate = useNavigate()
  const options = useQuery({ queryKey: [...checkoutKey, 'options'], queryFn: ({ signal }) => getCheckoutOptions(signal) })
  const pendingPayment = useQuery({
    queryKey: ['payment-status', user?.id ?? null, 'pending'],
    queryFn: ({ signal }) => getPendingPayment(user?.id, signal),
    enabled: !loading && !failed,
  })
  const pending = pendingPayment.data
  const [method, setMethod] = useState<Method>()
  const [confirmed, setConfirmed] = useState(false)
  const [draft, setDraft] = useState<CheckoutDraft>()
  const idempotency = useRef<string | undefined>(undefined)
  const inFlight = useRef(false)
  const review = useMutation({ mutationFn: (data: CheckoutDraft) => reviewCheckout(data, user?.id) })
  const order = useMutation({
    mutationFn: ({ data, reviewed, key }: { data: CheckoutDraft; reviewed: string; key: string }) => submitOrder(data, reviewed, key, user?.id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: cartKey })
      void client.invalidateQueries({ queryKey: ['account', user?.id, 'orders'] })
    },
  })
  const hosted = useMutation({
    mutationFn: async ({ data, reviewed, key }: { data: CheckoutDraft; reviewed: string; key: string }) => {
      const session = await startHostedCheckout(data, reviewed, key, user?.id)
      saveGuestOrderCode(session.id, session.guestToken)
      if (session.url) redirectToStripe(session.url)
      else navigate('/checkout/payment/' + session.id)
      return session
    },
  })
  const result = review.data
  const selected = method ?? (options.data?.shippingEnabled ? 'SHIPPING' : 'PICKUP')
  const waiting = order.isPending || hosted.isPending || review.isPending

  function resetReview() {
    if (!result && !order.error && !hosted.error) return
    review.reset()
    order.reset()
    hosted.reset()
    idempotency.current = undefined
    setConfirmed(false)
  }

  return <main className={shop.page}><div className={shop.content}>
    <h1>Checkout</h1>
    <Link to="/cart" className={shop.back}>Back to cart</Link>
    {pending && <p role="status">
      You have an unpaid order <Link to={`/checkout/payment/${pending.id}`} onClick={() => saveGuestOrderCode(pending.id, pending.guestToken)}>{pending.number}</Link>.
    </p>}
    {options.isPending && <p role="status">Loading delivery options…</p>}
    {options.isError && <p role="alert">Delivery options could not be loaded. <button type="button" onClick={() => void options.refetch()}>Try again</button></p>}
    {cart.isPending && !cart.authFailed && <p role="status">Loading cart…</p>}
    {(cart.isError || cart.authFailed) && <p role="alert">Could not load your cart. <button type="button" onClick={() => window.location.reload()}>Try again</button></p>}
    {cart.data?.items.length === 0 && <p>Your cart is empty.</p>}
    {options.data && !options.data.shippingEnabled && !options.data.pickupEnabled && <p>Delivery options are not configured yet. Orders cannot be submitted.</p>}
    {order.data ? <section className={styles.panel}>
      <h2>Test order {order.data.number}</h2>
      <p role="status">Your test order was recorded with payment pending. No payment was taken.</p>
      <p>Reservation expires {new Date(order.data.expiresAt).toLocaleString()}.</p>
      {order.data.guestToken && <details>
        <summary>Guest order access information</summary>
        <p>Keep your order access code private.</p><p>Order ID <code>{order.data.id}</code></p><p>Access code <code>{order.data.guestToken}</code></p>
      </details>}
      {user?.role === 'PATIENT' && <Link to="/account/orders">My Orders</Link>}
    </section> : !pending && options.data && !!cart.data?.items.length && !!(options.data.pickupEnabled || options.data.shippingEnabled) && <div className={styles.layout}>
      <form className={styles.panel} onChange={resetReview} onSubmit={(event) => {
        event.preventDefault()
        if (waiting) return
        const data = new FormData(event.currentTarget)
        const input = {
          fullName: String(data.get('name')), email: String(data.get('email')), phone: String(data.get('phone')),
          instructions: String(data.get('instructions')), method: selected, address: selected === 'SHIPPING' ? addressFromForm(data) : null,
        }
        setDraft(input)
        if (!order.error && !hosted.error) idempotency.current = undefined
        setConfirmed(false)
        review.mutate(input)
      }}>
        <h2>Contact and delivery</h2>
        <fieldset disabled={waiting} className={styles.fields}>
          <label>Full name<input name="name" autoComplete="name" required maxLength={120} defaultValue={user?.fullName} /></label>
          <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} defaultValue={user?.email} /></label>
          <label>Phone number<input name="phone" type="tel" autoComplete="tel" required minLength={7} maxLength={32} /></label>
          <label>Delivery method<select value={selected} onChange={(event) => setMethod(event.target.value as Method)}>
            {options.data.shippingEnabled && <option value="SHIPPING">Shipping</option>}{options.data.pickupEnabled && <option value="PICKUP">Local Pickup</option>}
          </select></label>
          {selected === 'SHIPPING' && <><p className={styles.full}>United States shipping address</p><OrderAddressFields /></>}
          <label className={styles.full}>Delivery instructions (optional)<textarea name="instructions" maxLength={500} rows={3} /></label>
        </fieldset>
        <button type="submit" disabled={waiting}>{review.isPending ? 'Calculating…' : 'Review order'}</button>
        {review.isError && <p role="alert">{authErrorMessage(review.error, 'Could not review this order.')}</p>}
      </form>
      <section className={styles.panel}>
        <h2>Order review</h2>
        {!options.data.development && !options.data.stripe && <p>Online payment is unavailable until Stripe and tax settings are configured.</p>}
        {!result ? <p>Review your contact and delivery details to calculate the total.</p> : <>
          <ul className={styles.lines}>{result.items.map((item) => <li key={item.productId}>
            <strong>{item.name}</strong> · {item.quantity} × {dollars.format(item.unitPriceCents / 100)} · {dollars.format(item.lineTotalCents / 100)}
            {!item.available && <p>Unavailable in the requested quantity.</p>}
            {item.priceChanged && <p>Price changed since it was added to your cart.</p>}
          </li>)}</ul>
          <dl className={styles.totals}>{[
            ['Subtotal', result.subtotalCents], ['Shipping', result.shippingCents], ['Taxes', result.taxCents], ['Total', result.totalCents],
          ].map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{typeof amount === 'number' ? dollars.format(amount / 100) : 'Unavailable'}</dd></div>)}</dl>
          {result.pickup && <div><h3>Pickup location</h3><OrderAddress address={result.pickup.address} /><p>{result.pickup.instructions}</p></div>}
          {result.blocked && <p role="status">{result.blocked}</p>}
          {result.reviewed && <><label className={styles.check}>
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> I confirm the products and current total.
          </label><button type="button" disabled={!confirmed || waiting} onClick={async () => {
            if (!draft || !result.reviewed || inFlight.current) return
            inFlight.current = true
            idempotency.current ??= crypto.randomUUID()
            try {
              const payload = { data: draft, reviewed: result.reviewed, key: idempotency.current }
              if (options.data.stripe) await hosted.mutateAsync(payload)
              else await order.mutateAsync(payload)
            }
            catch { /* The mutation provides feedback below. */ }
            finally { inFlight.current = false }
          }}>{order.isPending || hosted.isPending ? 'Submitting…' : options.data.stripe ? 'Continue to secure payment' : 'Create unpaid test order'}</button></>}
          {(order.isError || hosted.isError) && <p role="alert">{authErrorMessage(hosted.error ?? order.error, 'Could not create the order.')}</p>}
        </>}
      </section>
    </div>}
  </div></main>
}
