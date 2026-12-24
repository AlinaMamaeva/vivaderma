import { usePaymentPreview, useShopPreview } from '../../context/ReleaseContext'
import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { adminOrdersKey, type AdminPayment, type PaymentStatus } from '../../services/api/orders'
import { refundPayment } from '../../services/api/payments'
import { dollars } from '../../services/api/shop'
import { displayReceived, statusLabel } from './AdminUi'
import styles from './Orders.module.scss'
import { OrderDialog } from './OrderDialog'

// Parse the decimal digits directly so values such as 1.15 never round down.
function refundCents(value: string) {
  const text = value.trim()
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(text)) return null
  const [whole, fraction = ''] = text.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return cents > 0 && cents <= 99_999_999 ? cents : null
}

export function OrderPayment({ orderId, number, payment, status }: { status: PaymentStatus; orderId: string; number: string; payment: AdminPayment }) {
  const shop = useShopPreview()
  const payments = usePaymentPreview()
  const [confirm, setConfirm] = useState(false)
  const [partial, setPartial] = useState(false)
  const [amount, setAmount] = useState('')
  const key = useRef<{ cents: number; reason: string; requestKey: string } | undefined>(undefined)
  const client = useQueryClient()
  const pending = payment.refunds.filter(({ state }) => state === 'REQUESTED' || state === 'PENDING')
    .reduce((amount, row) => amount + row.amountCents, 0)
  const remaining = Math.max(0, payment.amountCents - payment.refundedCents - pending)
  const value = partial ? amount : (remaining / 100).toFixed(2)
  const cents = refundCents(value)
  const invalidAmount = cents === null || cents > remaining || (partial && cents === remaining)
  const amountError = cents === null ? 'Enter a positive USD amount with up to two decimal places.'
    : cents > remaining ? 'This exceeds the available balance.'
    : 'Choose Full refund to return the entire balance.'
  const refund = useMutation({
    mutationFn: ({ cents, reason, requestKey }: { cents: number; reason: string; requestKey: string }) =>
      refundPayment(orderId, { cents, reason, requestKey }),
    onSuccess: async () => {
      setConfirm(false)
      key.current = undefined
      await client.invalidateQueries({ queryKey: adminOrdersKey })
    },
  })

  return <section className={styles.panel} aria-label="Stripe payment">
    <div className={styles.paymentHeading}>
      <h2>Stripe Payment</h2>
      <span className={styles.badge} data-status={status}>{statusLabel(status)}</span>
    </div>
    <p>{payment.live ? 'Live payment' : 'Test payment'}</p>
    <dl className={styles.paymentFields}>
      <div><dt>Paid amount</dt><dd>{dollars.format((payment.paidAt ? payment.amountCents : 0) / 100)}</dd></div>
      <div><dt>Refunded amount</dt><dd>{dollars.format(payment.refundedCents / 100)}</dd></div>
      <div><dt>Payment date</dt><dd>{payment.paidAt ? displayReceived(payment.paidAt) : 'Not paid'}</dd></div>
    </dl>
    {payment.paidAt && !payment.stripeTaxSaleId && <p>Tax recording pending</p>}
    <details className={styles.references}>
      <summary>Payment Details</summary>
      <p>Stripe status · {statusLabel(payment.state)}</p>
      {payment.stripeIntentId && <p>Payment reference <code>{payment.stripeIntentId}</code></p>}
      {payment.stripeSessionId && <p>Checkout session <code>{payment.stripeSessionId}</code></p>}
      {payment.stripeTaxSaleId && <p>Tax reference <code>{payment.stripeTaxSaleId}</code></p>}
      {payment.refunds.map(row => row.stripeRefundId && <p key={row.id}>Refund on {displayReceived(row.createdAt)} <code>{row.stripeRefundId}</code></p>)}
    </details>
    {payment.needsReview && <p role="status">Stripe reconciliation requires review.</p>}
    <h3>Payment history</h3>
    {payment.events.length ? <ul className={styles.timeline}>{payment.events.map((event) => <li key={event.id}>
      {displayReceived(event.createdAt)} · {statusLabel(event.type)}
    </li>)}</ul> : <p>No payment events yet.</p>}
    <h3>Refund history</h3>
    {payment.refunds.length ? <ul className={styles.timeline}>{payment.refunds.map((row) => <li key={row.id}>
      {displayReceived(row.createdAt)} · {dollars.format(row.amountCents / 100)} · {statusLabel(row.state)}<br />{row.reason}
    </li>)}</ul> : <p>No refunds yet.</p>}
    {(!shop || payments) && payment.state === 'PAID' && remaining > 0 && <>
      <button disabled={refund.isPending} onClick={() => { refund.reset(); setPartial(false); setAmount(''); setConfirm(true) }}>Request refund</button>
      {confirm && <OrderDialog title="Confirm refund" submit={invalidAmount ? 'Confirm refund' : `Refund ${dollars.format(cents / 100)}`}
        busy={refund.isPending} invalid={invalidAmount}
        error={refund.error} onClose={() => setConfirm(false)} onSubmit={async form => {
          const reason = String(form.get('reason')).trim()
          if (!reason || invalidAmount || cents === null) return
          if (key.current?.cents !== cents || key.current.reason !== reason) {
            key.current = { cents, reason, requestKey: crypto.randomUUID() }
          }
          await refund.mutateAsync(key.current)
        }}>
        <p>Order {number} · {payment.live ? 'Live payment' : 'Test payment'}</p>
        <p className={styles.balance}>Available balance <strong>{dollars.format(remaining / 100)}</strong></p>
        <div role="radiogroup" aria-label="Refund type" className={styles.refundOptions}>
          <label><input type="radio" name="refundType" value="full" checked={!partial}
            onChange={() => { refund.reset(); setPartial(false) }} />Full refund</label>
          <label><input type="radio" name="refundType" value="partial" checked={partial} disabled={remaining <= 1}
            onChange={() => { refund.reset(); setPartial(true) }} />Partial refund</label>
        </div>
        <label>Refund amount (USD)
          <input name="amount" inputMode="decimal" readOnly={!partial} required value={value} placeholder="0.00"
            aria-invalid={invalidAmount && !!value} aria-describedby={invalidAmount && value ? 'refund-error' : undefined}
            onChange={event => { refund.reset(); setAmount(event.target.value) }} />
        </label>
        {invalidAmount && value && <p role="alert" id="refund-error">{amountError}</p>}
        <p className={styles.refundNote}>Funds return to the original payment method. Refunds do not automatically restore inventory.</p>
        <p className={styles.refundTotal} role="status">Refund total <strong>{invalidAmount ? '—' : dollars.format(cents / 100)}</strong></p>
      </OrderDialog>}
    </>}
    {refund.isSuccess && <p role="status">Refund request recorded. Watch the history for Stripe confirmation.</p>}
  </section>
}
