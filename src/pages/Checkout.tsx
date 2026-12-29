import { usePaymentPreview } from '../context/ReleaseContext'
import { ArrowLeft, ImageOff, Store, Truck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OrderAddressFields, addressFromForm } from '../components/OrderAddressFields'
import { useAuth } from '../context/AuthContext'
import { useCart } from '../hooks/useCart'
import { usePaymentActionScope } from '../hooks/usePaymentActionScope'
import { authErrorMessage } from '../services/api/auth'
import { cartKey } from '../services/api/cart'
import { checkoutKey, getCheckoutOptions, reviewCheckout, submitOrder, type CheckoutDraft, type Method } from '../services/api/orders'
import { getPendingPayment, redirectToStripe, startHostedCheckout } from '../services/api/payments'
import { saveGuestOrderCode } from '../services/guestOrderAccess'
import { dollars, productImageUrl } from '../services/api/shop'
import shop from './Shop.module.scss'
import styles from './Checkout.module.scss'

const money = (amount: number) => dollars.format(amount / 100)

export function Checkout() {
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [])
  const { user, credentialEpoch } = useAuth()
  return <CheckoutForm key={`${user?.id ?? 'guest'}:${credentialEpoch}`} />
}
function CheckoutForm() {
  const simulated = usePaymentPreview()
  const { user, loading, failed, credentialEpoch, credentialsCurrent } = useAuth()
  const cart = useCart()
  const client = useQueryClient()
  const navigate = useNavigate()
  const beginAction = usePaymentActionScope()
  const options = useQuery({ queryKey: [...checkoutKey, 'options'], queryFn: ({ signal }) => getCheckoutOptions(signal) })
  const pendingPayment = useQuery({
    queryKey: ['payment-status', user?.id ?? null, 'pending', credentialEpoch],
    queryFn: async ({ signal }) => {
      if (!credentialsCurrent()) throw new Error('Session changed.')
      const result = await getPendingPayment(user?.id, signal)
      signal.throwIfAborted()
      if (!credentialsCurrent()) throw new Error('Session changed.')
      return result
    },
    enabled: !loading && !failed,
  })
  const pending = credentialsCurrent() ? pendingPayment.data : undefined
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
    mutationFn: async ({ data, reviewed, key, stillCurrent }: { data: CheckoutDraft; reviewed: string; key: string; stillCurrent: () => boolean }) => {
      if (!stillCurrent()) return
      const session = await startHostedCheckout(data, reviewed, key, user?.id)
      if (!stillCurrent()) {
        void client.invalidateQueries({ queryKey: ['payment-status', user?.id ?? null, 'pending'] })
        return
      }
      saveGuestOrderCode(session.id, session.guestToken)
      if (session.url) redirectToStripe(session.url)
      else navigate('/checkout/payment/' + session.id)
      return session
    },
  })
  const summary = useRef<HTMLElement>(null)
  const [validation, setValidation] = useState('')
  const result = review.data
  useEffect(() => {
    if (result) summary.current?.focus()
  }, [result])
  const selected = method ?? (options.data?.shippingEnabled ? 'SHIPPING' : 'PICKUP')
  const waiting = order.isPending || hosted.isPending || review.isPending

  const subtotal = cart.data?.subtotalCents ?? 0
  const threshold = options.data?.freeThresholdCents
  const rate = threshold != null && subtotal >= threshold ? 0 : options.data?.flatRateCents
  const estimate = selected === 'PICKUP' ? 0 : rate
  const shipping = result ? result.shippingCents : estimate
  const items = result?.items ?? cart.data?.items.map(item => ({
    ...item, lineTotalCents: item.totalCents, available: item.availability === 'available',
  })) ?? []

  function resetReview() {
    setValidation('')
    if (!review.isError && !result && !order.error && !hosted.error) return
    review.reset()
    order.reset()
    hosted.reset()
    idempotency.current = undefined
    setConfirmed(false)
  }

  return <main className={`${shop.page} ${styles.checkout}`}><div className={shop.content}>
    <Link to="/cart" className={styles.back}><ArrowLeft size={17} />Back to Shopping Bag</Link>
    <h1>Checkout</h1>
    {simulated && <p role="status">Local simulation only. Tax is fictional and no money will be charged.</p>}
    {pendingPayment.isPending && !failed && <p role="status">Checking for pending orders…</p>}
    {pendingPayment.isError && <p role="alert">We couldn’t check for pending orders. <button onClick={() => void pendingPayment.refetch()}>Try again</button></p>}
    {pending && <p role="status">
      You have an unpaid order <Link to={`/checkout/payment/${pending.id}`} onClick={() => { if (credentialsCurrent()) saveGuestOrderCode(pending.id, pending.guestToken) }}>{pending.number}</Link>.
    </p>}
    {options.isPending && <p role="status">Loading delivery options…</p>}
    {options.isError && <p role="alert">Delivery options could not be loaded. <button type="button" onClick={() => void options.refetch()}>Try again</button></p>}
    {cart.isPending && !cart.authFailed && <p role="status">Loading cart…</p>}
    {(cart.isError || cart.authFailed) && <p role="alert">Could not load your cart. <button type="button" onClick={() => window.location.reload()}>Try again</button></p>}
    {!order.data && !pending && cart.data?.items.length === 0 && <p>Your cart is empty.</p>}
    {options.data && !options.data.shippingEnabled && !options.data.pickupEnabled && <p>Delivery options are not configured yet. Orders cannot be submitted.</p>}
    {order.data ? <section className={styles.panel}>
      <h2>Test order {order.data.number}</h2>
      <p role="status">Your test order was recorded with payment pending. No payment was taken.</p>
      <p>Reservation expires {new Date(order.data.expiresAt).toLocaleString()}.</p>
      {order.data.guestToken && <details>
        <summary>Guest order access information</summary>
        <p>Keep your order access code private. Guest access is available for 30 days from order creation.</p><p>Order ID <code>{order.data.id}</code></p><p>Access code <code>{order.data.guestToken}</code></p>
      </details>}
      {user?.role === 'PATIENT' && <Link to="/account/orders">My Orders</Link>}
    </section> : pendingPayment.isSuccess && !pending && !cart.isError && !failed && options.isSuccess && options.data && !!cart.data?.items.length && !!(options.data.pickupEnabled || options.data.shippingEnabled) && <div className={styles.layout}>
      <form id="checkout-details" className={styles.stack} onChange={resetReview} onInvalid={event => {
        const field = event.target as HTMLInputElement
        setValidation(current => current || (field.labels?.[0]?.firstChild?.textContent ?? 'Field') + ' — ' + field.validationMessage)
      }} onSubmit={(event) => {
        event.preventDefault()
        if (waiting || inFlight.current) return
        const data = new FormData(event.currentTarget)
        const input = {
          fullName: String(data.get('name')), email: String(data.get('email')), phone: String(data.get('phone')),
          instructions: String(data.get('instructions')), method: selected, address: selected === 'SHIPPING' ? addressFromForm(data) : null,
        }
        if (input.fullName.trim().length < 2 || input.phone.replace(/\D/g, '').length < 7) {
          setValidation('Enter your full name and a phone number with at least seven digits.')
          return
        }
        setDraft(input)
        if (!order.error && !hosted.error) idempotency.current = undefined
        setConfirmed(false)
        inFlight.current = true
        review.mutate(input, { onSettled: () => { inFlight.current = false } })
      }}>
        {!options.data.stripe && <p className={styles.notice}>Online payment is currently unavailable. You haven’t been charged.</p>}
        <a className={styles.summaryLink} href="#summary-title">View order summary</a>
        <section className={styles.panel}><h2>Contact Information</h2>
        <fieldset disabled={waiting} className={styles.fields}>
          <label className={styles.full}>Full name<input name="name" autoComplete="name" required maxLength={120} defaultValue={user?.fullName} /></label>
          <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} defaultValue={user?.email} /></label>
          <label>Phone number<input name="phone" type="tel" autoComplete="tel" required minLength={7} maxLength={32} /></label>
        </fieldset></section>
        <section className={styles.panel}>
          <h2 id="delivery-title">Delivery Method</h2>
          <fieldset className={styles.methods} aria-labelledby="delivery-title" disabled={waiting}>
            {options.data.shippingEnabled && <label>
              <input type="radio" name="method" checked={selected === 'SHIPPING'} onChange={() => setMethod('SHIPPING')} />
              <Truck size={21} /><strong>Shipping</strong>
              <span>{rate == null ? 'At review' : rate === 0 ? 'Free' : money(rate)}</span>
            </label>}
            {options.data.pickupEnabled && <label>
              <input type="radio" name="method" checked={selected === 'PICKUP'} onChange={() => setMethod('PICKUP')} />
              <Store size={21} /><strong>Local Pickup</strong><span>Free</span>
            </label>}
          </fieldset>
          {selected === 'SHIPPING' && threshold != null && threshold > 0 && <p>Free shipping on orders of {money(threshold)} or more in eligible states.</p>}
          {selected === 'PICKUP' && !result?.pickup && <p>Pickup details will be provided directly by Viva Derma after your order is placed.</p>}
        </section>
        <section className={styles.panel} hidden={selected !== 'SHIPPING'}>
          <h2>Shipping Address</h2>
          <fieldset className={styles.fields} disabled={waiting || selected !== 'SHIPPING'}><OrderAddressFields /></fieldset>
        </section>
        <label className={styles.notes}>Order instructions (optional)<textarea name="instructions" disabled={waiting} maxLength={500} rows={3} /></label>
        {validation && <p role="alert">{validation}</p>}
      </form>
      <section className={styles.panel} ref={summary} tabIndex={-1} aria-labelledby="summary-title">
        <h2 id="summary-title" tabIndex={-1}>Order Summary</h2>
        <ul className={styles.lines}>{items.map(item => {
          const image = cart.data?.items.find(line => line.productId === item.productId)?.image
          return <li key={item.productId}>
            <div className={styles.thumb}>{image ? <img src={productImageUrl(image)} alt="" /> : <ImageOff size={20} />}</div>
            <div><strong>{item.name}</strong><p>{item.quantity} × {item.unitPriceCents == null ? 'Unavailable' : money(item.unitPriceCents)}</p>
              {!item.available && <p role="alert">Check availability in your bag.</p>}
              {item.priceChanged && <p>Price updated</p>}
            </div>
            <strong>{item.available ? money(item.lineTotalCents) : '—'}</strong>
          </li>
        })}</ul>
        <dl className={styles.totals}>
          <div><dt>Subtotal</dt><dd>{money(result?.subtotalCents ?? subtotal)}</dd></div>
          <div><dt>{selected === 'PICKUP' ? 'Local pickup' : 'Shipping'}</dt><dd>{shipping == null ? 'Unavailable' : money(shipping)}</dd></div>
          <div><dt>Taxes</dt><dd>{result ? result.taxCents == null ? 'Unavailable' : money(result.taxCents) : 'At review'}</dd></div>
          <div><dt>{result ? 'Total' : 'Estimated total before tax'}</dt><dd>{result ? result.totalCents == null ? 'Unavailable' : money(result.totalCents) : estimate == null ? 'At review' : money(subtotal + estimate)}</dd></div>
        </dl>
        <p role="status">{review.isPending ? 'Checking prices, delivery and taxes…' : result?.reviewed ? 'Order reviewed. The server confirmed these totals.' : result ? 'Review complete. Your order has not been placed.' : 'Review your order to confirm delivery and taxes.'}</p>
        <button type="submit" form="checkout-details" disabled={waiting}>{review.isPending ? 'Calculating…' : 'Review order'}</button>
        {review.isError && <p role="alert">{authErrorMessage(review.error, 'Could not review this order.')}</p>}
        {options.data.stripe && result && result.taxCents == null && result.shippingCents != null && <p className={styles.notice}>Online payment is currently unavailable. You haven’t been charged.</p>}
        {result && <>
          {result.pickup && <div><h3>Local pickup</h3><p>{result.pickup.instructions}</p></div>}
          {result.blocked && <p role="alert">{result.blocked}</p>}
          {result.reviewed && !result.blocked && <details>
            <summary>Return &amp; Refund Policy</summary>
            <p>Return unopened products, including sale items, within 14 days of delivery or pickup.
              Opened cosmetics are eligible only if defective or where required by law.</p>
            <p>Proof of purchase is required. Contact vivadermanyc@gmail.com for return instructions.
              You pay return shipping unless the product is defective or we made an error.
              Approved refunds go to the original payment method. No restocking fee applies.</p>
          </details>}
          {result.reviewed && !result.blocked && result.totalCents != null && result.taxCents != null && (options.data.stripe || options.data.development) && <><label className={styles.check}>
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> I confirm the products and current total.
          </label><button type="button" disabled={!confirmed || waiting} onClick={async () => {
            if (!draft || !result.reviewed || !confirmed || waiting || inFlight.current) return
            inFlight.current = true
            idempotency.current ??= crypto.randomUUID()
            try {
              const payload = { data: draft, reviewed: result.reviewed, key: idempotency.current }
              if (options.data.stripe) await hosted.mutateAsync({ ...payload, stillCurrent: beginAction() })
              else await order.mutateAsync(payload)
            }
            catch { /* The mutation provides feedback below. */ }
            finally { inFlight.current = false }
          }}>{order.isPending || hosted.isPending ? 'Submitting…' : simulated ? 'Simulate payment' : options.data.stripe ? 'Continue to secure payment' : 'Create unpaid test order'}</button></>}
          {(order.isError || hosted.isError) && <p role="alert">{authErrorMessage(hosted.error ?? order.error, 'Could not create the order.')}</p>}
        </>}
      </section>
    </div>}
  </div></main>
}
