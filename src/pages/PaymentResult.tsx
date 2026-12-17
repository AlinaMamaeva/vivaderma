import { useEffect, useState } from 'react'
import { isAxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router'
import { useAuth } from '../context/AuthContext'
import { authErrorMessage } from '../services/api/auth'
import { cartKey } from '../services/api/cart'
import { cancelPayment, getPayment, guestOrderCode, redirectToStripe, resumePayment, saveGuestOrderCode } from '../services/api/payments'
import { dollars } from '../services/api/shop'
import shop from './Shop.module.scss'
import checkout from './Checkout.module.scss'

export function PaymentResult() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  return <PaymentStatus key={id + (user?.id ?? ':guest')} id={id} />
}

function PaymentStatus({ id }: { id: string }) {
  const [parameters] = useSearchParams()
  const { user, loading, failed } = useAuth()
  const client = useQueryClient()
  const [code, setCode] = useState(() => guestOrderCode(id))
  const returned = parameters.get('returned')
  const queryKey = ['payment-status', user?.id ?? null, id, code.length > 0]
  const payment = useQuery({
    queryKey, queryFn: ({ signal }) => getPayment(id, user?.id, code, signal), enabled: !loading && !failed,
    retry: false,
    refetchInterval: ({ state }) => state.data && ['CREATING', 'OPEN', 'REVIEW'].includes(state.data.state) ? 5000 : false,
  })
  const action = useMutation({
    mutationFn: async (mode: 'resume' | 'cancel') => {
      if (mode === 'cancel') await cancelPayment(id, user?.id, code)
      else {
        const { url } = await resumePayment(id, user?.id, code)
        if (url) redirectToStripe(url)
      }
    },
    onSettled: async () => {
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: ['payment-status', user?.id ?? null, 'pending'] })])
    },
  })
  const paid = payment.data?.state === 'PAID'
  useEffect(() => {
    if (paid) {
      void client.invalidateQueries({ queryKey: cartKey })
      void client.invalidateQueries({ queryKey: ['payment-status', user?.id ?? null, 'pending'] })
      if (user) void client.invalidateQueries({ queryKey: ['account', user.id, 'orders'] })
    }
  }, [paid, client, user])
  const order = payment.data?.order
  const terminal = payment.data?.state === 'EXPIRED'
  const showAccess = isAxiosError(payment.error) && payment.error.response?.status === 404

  return <main className={shop.page}><div className={shop.content}>
    <h1>{paid ? 'Order confirmation' : terminal ? 'Payment closed' : 'Payment status'}</h1>
    {payment.isPending && !failed && <p role="status">Checking payment…</p>}
    {failed && <p role="alert">Could not verify your session. <button type="button" onClick={() => window.location.reload()}>Try again</button></p>}
    {payment.isError && <p role="alert">{authErrorMessage(payment.error, 'Could not load payment.')} <button type="button" onClick={() => void payment.refetch()}>Try again</button></p>}
    {showAccess && <form onSubmit={(event) => {
      event.preventDefault()
      const next = String(new FormData(event.currentTarget).get('access')).trim()
      saveGuestOrderCode(id, next); setCode(next)
      if (next.length > 0 && code.length > 0) void client.invalidateQueries({ queryKey })
    }}>
      <label>Guest order access code <input name="access" type="password" autoComplete="off" pattern="[0-9a-f]{64}" required /></label>
      <button type="submit">Open order</button>
    </form>}
    {order && <section className={checkout.panel}>
      <h2>{order.number}</h2>
      {paid && <p role="status">{order.paymentStatus === 'REFUNDED' ? 'Stripe confirmed a full refund.' : 'Stripe confirmed your payment.'}</p>}
      {terminal && <p role="status">This session expired or was cancelled. Your cart is available for a new checkout.</p>}
      {!paid && !terminal && (returned === 'cancel'
        ? <p role="status">You left Stripe Checkout. You can resume payment or close this session.</p>
        : order.paymentStatus === 'FAILED'
          ? <p role="status">A payment attempt was declined. Resume checkout to try again.</p>
          : <p role="status">Payment Processing. We are waiting for Stripe to confirm the result.</p>)}
      {payment.data?.needsReview && <p>Payment is under review. Keep your order number.</p>}
      <ul className={checkout.lines}>{order.items.map((item, index) => <li key={index}>
        {item.quantity} × {item.name} · {dollars.format(item.lineTotalCents / 100)}
      </li>)}</ul>
      <p>Shipping {dollars.format(order.shippingCents / 100)} · Tax {dollars.format(order.taxCents / 100)} · <strong>Total {dollars.format(order.totalCents / 100)}</strong></p>
      {payment.data && payment.data.refundedCents > 0 && <p>Refunded {dollars.format(payment.data.refundedCents / 100)}</p>}
      {code && <details><summary>Guest access</summary><p>Save this page and keep this access code private.</p><code>{code}</code></details>}
      {paid && user?.role === 'PATIENT' && <p><Link to="/account/orders">My Orders</Link></p>}
      {!paid && !terminal && <>
        <button type="button" disabled={action.isPending} onClick={() => action.mutate('resume')}>Resume Stripe payment</button>
        <button type="button" disabled={action.isPending} onClick={() => {
          if (window.confirm('Cancel this unpaid session and release its reservation?')) action.mutate('cancel')
        }}>Cancel unpaid session</button>
        {action.isError && <p role="alert">{authErrorMessage(action.error, 'Could not update payment.')}</p>}
      </>}
    </section>}
    <p><Link to="/cart">Back to cart</Link></p>
  </div></main>
}
