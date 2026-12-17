import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { adminOrdersKey, type AdminPayment } from '../../services/api/orders'
import { refundPayment } from '../../services/api/payments'
import { dollars } from '../../services/api/shop'
import { UpdateFeedback, displayReceived, statusLabel } from './AdminUi'
import styles from './AdminPages.module.scss'
import editor from './ClinicManagement.module.scss'

export function OrderPayment({ orderId, payment }: { orderId: string; payment: AdminPayment }) {
  const [confirm, setConfirm] = useState(false)
  const key = useRef<string | undefined>(undefined)
  const client = useQueryClient()
  const pending = payment.refunds.filter(({ state }) => state === 'REQUESTED' || state === 'PENDING')
    .reduce((amount, row) => amount + row.amountCents, 0)
  const remaining = Math.max(0, payment.amountCents - payment.refundedCents - pending)
  const refund = useMutation({
    mutationFn: ({ cents, reason, requestKey }: { cents: number; reason: string; requestKey: string }) =>
      refundPayment(orderId, { cents, reason, requestKey }),
    onSuccess: async () => {
      setConfirm(false)
      key.current = undefined
      await client.invalidateQueries({ queryKey: adminOrdersKey })
    },
  })

  return <section className={editor.inventory} aria-label="Stripe payment">
    <h3>Stripe payment</h3>
    <p>{payment.live ? 'Live' : 'Test'} · {statusLabel(payment.state)} · Paid {dollars.format((payment.paidAt ? payment.amountCents : 0) / 100)} · Refunded {dollars.format(payment.refundedCents / 100)}</p>
    {payment.paidAt && <p>Paid on {displayReceived(payment.paidAt)}{!payment.stripeTaxSaleId && ' · Tax recording pending'}</p>}
    {payment.stripeIntentId && <p>Payment reference <code>{payment.stripeIntentId}</code></p>}
    {payment.needsReview && <p role="status">Stripe reconciliation requires review.</p>}
    <h4>Payment history</h4>
    {payment.events.length ? <ul className={styles.list}>{payment.events.map((event) => <li key={event.id}>
      {displayReceived(event.createdAt)} · {statusLabel(event.type)}
    </li>)}</ul> : <p>No payment events yet.</p>}
    <h4>Refund history</h4>
    {payment.refunds.length ? <ul className={styles.list}>{payment.refunds.map((row) => <li key={row.id}>
      {displayReceived(row.createdAt)} · {dollars.format(row.amountCents / 100)} · {statusLabel(row.state)}<br />{row.reason}
    </li>)}</ul> : <p>No refunds yet.</p>}
    {payment.state === 'PAID' && remaining > 0 && (confirm ? <form className={editor.form} onChange={() => {
      if (refund.isError) { refund.reset(); key.current = undefined }
    }} onSubmit={(event) => {
      event.preventDefault()
      if (refund.isPending) return
      const form = new FormData(event.currentTarget)
      key.current ??= crypto.randomUUID()
      refund.mutate({ cents: Number(form.get('cents')), reason: String(form.get('reason')), requestKey: key.current })
    }}>
      <p>Refundable balance {dollars.format(remaining / 100)}. This financial refund leaves inventory unchanged.</p>
      <fieldset className={editor.fields} disabled={refund.isPending}>
        <label>Refund amount in USD cents<input required name="cents" type="number" min={1} max={remaining} defaultValue={remaining} /></label>
        <label>Refund reason<input name="reason" required maxLength={250} /></label>
      </fieldset>
      <div className={styles.actions}>
        <button type="submit" disabled={refund.isPending}>Confirm Stripe refund</button>
        <button type="button" disabled={refund.isPending} onClick={() => setConfirm(false)}>Go back</button>
      </div>
    </form> : <button type="button" onClick={() => { refund.reset(); setConfirm(true) }}>Request refund</button>)}
    <UpdateFeedback pending={refund.isPending} success={false} error={refund.error} />
    {refund.isSuccess && <p role="status">Refund request recorded. Watch the history for Stripe confirmation.</p>}
  </section>
}
