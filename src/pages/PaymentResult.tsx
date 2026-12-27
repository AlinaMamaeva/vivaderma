import { usePaymentPreview } from '../context/ReleaseContext'
import { useEffect, useState } from 'react'
import { isAxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router'
import { useAuth } from '../context/AuthContext'
import { usePaymentActionScope } from '../hooks/usePaymentActionScope'
import { authErrorMessage } from '../services/api/auth'
import { cartKey } from '../services/api/cart'
import { cancelPayment, getPayment, redirectToStripe, resumePayment } from '../services/api/payments'
import { clearGuestOrderCode, readGuestOrderAccess, saveGuestOrderCode } from '../services/guestOrderAccess'
import { dollars } from '../services/api/shop'
import shop from './Shop.module.scss'
import checkout from './Checkout.module.scss'

export function PaymentResult() {
  const { id = '' } = useParams()
  const { user, credentialEpoch } = useAuth()
  return <PaymentStatus key={`${id}:${user?.id ?? 'guest'}:${credentialEpoch}`} id={id} />
}

function PaymentStatus({ id }: { id: string }) {
  const simulated = usePaymentPreview()
  const [parameters] = useSearchParams()
  const { user, loading, failed, credentialEpoch, credentialsCurrent } = useAuth()
  const client = useQueryClient()
  const [access, setAccess] = useState(() => readGuestOrderAccess(id))
  const [accessVersion, setAccessVersion] = useState(0)
  const code = access?.code ?? ''
  const returned = parameters.get('returned')
  const beginAction = usePaymentActionScope(id, accessVersion)
  const queryKey = ['payment-status', user?.id ?? null, id, credentialEpoch, accessVersion]
  const payment = useQuery({
    queryKey, queryFn: async ({ signal }) => {
      if (!credentialsCurrent()) throw new Error('Session changed.')
      const result = await getPayment(id, user?.id, access && access.expiresAt > Date.now() ? code : '', signal)
      signal.throwIfAborted()
      if (!credentialsCurrent()) throw new Error('Session changed.')
      return result
    }, enabled: !loading && !failed,
    retry: false, gcTime: 0,
    refetchInterval: ({ state }) => state.data && ['CREATING', 'OPEN', 'REVIEW'].includes(state.data.state) ? 5000 : false,
  })
  useEffect(() => {
    if (!access) return
    const timeout = setTimeout(() => {
      clearGuestOrderCode(id)
      setAccess(undefined)
      setAccessVersion(version => version + 1)
    }, Math.max(0, access.expiresAt - Date.now()))
    return () => clearTimeout(timeout)
  }, [access, id])
  const action = useMutation({
    mutationFn: async ({ mode, stillCurrent }: { mode: 'resume' | 'cancel'; stillCurrent: () => boolean }) => {
      if (!stillCurrent() || !credentialsCurrent() || (access && access.expiresAt <= Date.now())) return
      if (mode === 'cancel') await cancelPayment(id, user?.id, code)
      else {
        const { url } = await resumePayment(id, user?.id, code)
        if (url && stillCurrent() && (!access || access.expiresAt > Date.now())) redirectToStripe(url)
      }
    },
    onSettled: async () => {
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: ['payment-status', user?.id ?? null, 'pending'] })])
    },
  })
  const details = payment.isSuccess && !failed && !loading && credentialsCurrent() ? payment.data : undefined
  const paid = details?.state === 'PAID'
  const terminal = details?.state === 'EXPIRED'
  useEffect(() => {
    if (paid || terminal) clearGuestOrderCode(id)
    if (paid) {
      void client.invalidateQueries({ queryKey: cartKey })
      void client.invalidateQueries({ queryKey: ['payment-status', user?.id ?? null, 'pending'] })
      if (user) void client.invalidateQueries({ queryKey: ['account', user.id, 'orders'] })
    }
  }, [paid, terminal, id, client, user])
  const order = details?.order
  const showAccess = isAxiosError(payment.error) && payment.error.response?.status === 404
  useEffect(() => {
    if (showAccess && access) clearGuestOrderCode(id)
  }, [showAccess, access, id])

  return <main className={shop.page}><div className={shop.content}>
    <h1>{paid ? 'Order confirmation' : terminal ? 'Payment closed' : 'Payment status'}</h1>
    {payment.isPending && !failed && <p role="status">Checking payment…</p>}
    {failed && <p role="alert">Could not verify your session. <button type="button" onClick={() => window.location.reload()}>Try again</button></p>}
    {payment.isError && <p role="alert">{authErrorMessage(payment.error, 'Could not load payment.')} <button type="button" onClick={() => void payment.refetch()}>Try again</button></p>}
    {showAccess && <form onSubmit={(event) => {
      event.preventDefault()
      const next = String(new FormData(event.currentTarget).get('access')).trim()
      const entry = saveGuestOrderCode(id, next)
      if (!entry) return
      setAccess(entry)
      setAccessVersion(version => version + 1)
    }}>
      <label>Guest order access code <input name="access" type="password" autoComplete="off" pattern="[0-9a-f]{64}" required /></label>
      <button type="submit">Open order</button>
    </form>}
    {order && <section className={checkout.panel}>
      <h2>{order.number}</h2>
      {paid && <p role="status">{simulated ? 'Local payment simulation. No money moved.' : order.paymentStatus === 'REFUNDED' ? 'Stripe confirmed a full refund.' : 'Stripe confirmed your payment.'}</p>}
      {terminal && <p role="status">This session expired or was cancelled. Your cart is available for a new checkout.</p>}
      {!paid && !terminal && (returned === 'cancel'
        ? <p role="status">You left Stripe Checkout. You can resume payment or close this session.</p>
        : order.paymentStatus === 'FAILED'
          ? <p role="status">A payment attempt was declined. Resume checkout to try again.</p>
          : <p role="status">Payment Processing. We are waiting for Stripe to confirm the result.</p>)}
      {details?.needsReview && <p>Payment is under review. Keep your order number.</p>}
      <ul className={checkout.lines}>{order.items.map((item, index) => <li key={index}>
        {item.quantity} × {item.name} · {dollars.format(item.lineTotalCents / 100)}
      </li>)}</ul>
      <p>Shipping {dollars.format(order.shippingCents / 100)} · Tax {dollars.format(order.taxCents / 100)} · <strong>Total {dollars.format(order.totalCents / 100)}</strong></p>
      {details && details.refundedCents > 0 && <p>Refunded {dollars.format(details.refundedCents / 100)}</p>}
      {code && <details><summary>Guest access</summary><p>Keep this code private. Guest access is available for 30 days from order creation.</p><code>{code}</code></details>}
      {paid && user?.role === 'PATIENT' && <p><Link to="/account/orders">My Orders</Link></p>}
      {!paid && !terminal && <>
        <button type="button" disabled={action.isPending} onClick={() => action.mutate({ mode: 'resume', stillCurrent: beginAction() })}>Resume Stripe payment</button>
        <button type="button" disabled={action.isPending} onClick={() => {
          if (window.confirm('Cancel this unpaid session and release its reservation?')) action.mutate({ mode: 'cancel', stillCurrent: beginAction() })
        }}>Cancel unpaid session</button>
        {action.isError && <p role="alert">{authErrorMessage(action.error, 'Could not update payment.')}</p>}
      </>}
    </section>}
    <p><Link to="/cart">Back to cart</Link></p>
  </div></main>
}
