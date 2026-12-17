import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OrderAddress } from '../../components/OrderAddressFields'
import { ShopPagination } from '../../components/ShopPagination'
import { adminOrdersKey, getAdminOrder, getAdminOrders, orderStatuses, paymentStatuses, setOrderStatus, type AdminOrder, type OrderStatus } from '../../services/api/orders'
import { dollars } from '../../services/api/shop'
import { OrderPayment } from './OrderPayment'
import { AdminFeedback, StatusBadge, UpdateFeedback, displayReceived, statusLabel } from './AdminUi'
import styles from './AdminPages.module.scss'
import editor from './ClinicManagement.module.scss'

function nextStatus(order: AdminOrder): OrderStatus | undefined {
  if (order.status === 'PENDING_PAYMENT' && order.paymentStatus !== 'PAID' && Date.parse(order.expiresAt) > Date.now()) return 'CANCELLED'
  if (order.paymentStatus !== 'PAID') return undefined
  if (order.status === 'CONFIRMED') return 'PROCESSING'
  if (order.status === 'PROCESSING') return order.method === 'SHIPPING' ? 'SHIPPED' : 'READY_FOR_PICKUP'
  if (order.status === 'READY_FOR_PICKUP' || order.status === 'SHIPPED') return 'COMPLETED'
}

function OrderDetails({ order }: { order: AdminOrder }) {
  const client = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const next = nextStatus(order)
  const action = useMutation({
    mutationFn: (payload: Parameters<typeof setOrderStatus>[1]) => setOrderStatus(order.id, payload),
    onSuccess: async () => {
      setConfirm(false)
      await Promise.all([adminOrdersKey, ['shop'], ['cart'], ['admin', 'shop']].map((queryKey) => client.invalidateQueries({ queryKey })))
    },
  })
  return <section className={styles.card}>
    <h2>Order {order.number}</h2>
    <p><StatusBadge status={order.status} /> <StatusBadge status={order.paymentStatus} /> · {statusLabel(order.method)}</p>
    {order.status === 'PENDING_PAYMENT' && <p>Reservation expires {displayReceived(order.expiresAt)}.</p>}
    <p>{order.fullName}<br />{order.email}<br />{order.phone}</p>
    {order.address && <OrderAddress address={order.address} />}
    {order.pickupInstructions && <p>Pickup instructions · {order.pickupInstructions}</p>}
    {order.instructions && <p>Customer instructions · {order.instructions}</p>}
    {order.tracking && <p>Tracking · {order.carrier} {order.tracking}</p>}
    <h3>Items</h3>
    <ul className={styles.list}>{order.items.map((item) => <li key={item.sku}>
      {item.name} · {item.sku} · {item.quantity} × {dollars.format(item.unitPriceCents / 100)} · {dollars.format(item.lineTotalCents / 100)}
    </li>)}</ul>
    <p>Subtotal {dollars.format(order.subtotalCents / 100)} · Shipping {dollars.format(order.shippingCents / 100)} · Tax {dollars.format(order.taxCents / 100)} · <strong>Total {dollars.format(order.totalCents / 100)}</strong></p>
    {order.payment && <OrderPayment orderId={order.id} payment={order.payment} />}
    <h3>Status history</h3>
    <ul className={styles.list}>{order.history.map((event) => <li key={event.id}>
      {displayReceived(event.createdAt)} · {statusLabel(event.status)} · {statusLabel(event.payment)}<br />{event.reason}
      {event.adminId && <small>Administrator {event.adminId}</small>}
    </li>)}</ul>
    {next && (confirm ? <form className={editor.form} key={next} onSubmit={(event) => {
      event.preventDefault()
      if (action.isPending) return
      const data = new FormData(event.currentTarget)
      action.mutate({ status: next, reason: String(data.get('reason')), ...(next === 'SHIPPED' ? { tracking: String(data.get('tracking')), carrier: String(data.get('carrier')) } : {}) })
    }}>
      <fieldset className={editor.fields} disabled={action.isPending}>
        <label>Reason<input required name="reason" maxLength={250} /></label>
        {next === 'SHIPPED' && <><label>Carrier<input name="carrier" required maxLength={120} /></label><label>Tracking number<input name="tracking" required maxLength={120} /></label></>}
      </fieldset>
      <div className={styles.actions}>
        <button type="submit" disabled={action.isPending}>Confirm {statusLabel(next).toLowerCase()}</button>
        <button type="button" disabled={action.isPending} onClick={() => setConfirm(false)}>Go back</button>
      </div>
    </form> : <button type="button" onClick={() => { action.reset(); setConfirm(true) }}>
      {next === 'CANCELLED' ? 'Cancel unpaid order' : `Set status to ${statusLabel(next).toLowerCase()}`}
    </button>)}
    <UpdateFeedback pending={action.isPending} success={action.isSuccess} error={action.error} />
  </section>
}

export function AdminOrders() {
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const [id, setId] = useState('')
  const list = useQuery({
    queryKey: [...adminOrdersKey, filters, page],
    queryFn: ({ signal }) => getAdminOrders({ ...filters, page, limit: 12 }, signal), refetchInterval: 60_000,
  })
  const detail = useQuery({ queryKey: [...adminOrdersKey, 'detail', id], queryFn: ({ signal }) => getAdminOrder(id, signal), enabled: !!id, refetchInterval: 60_000 })
  return <>
    <h1 className={styles.heading}>Orders</h1>
    {list.data && <dl className={styles.metrics}>{([
      ['Total orders', list.data.stats.all], ['Awaiting payment', list.data.stats.awaitingPayment],
      ['In fulfillment', list.data.stats.fulfillment], ['Completed', list.data.stats.completed],
    ] as const).map(([label, count]) => <div key={label} className={styles.card}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>}
    <section className={styles.card}>
      <form className={styles.filters} onSubmit={(event) => {
        event.preventDefault()
        const entries = Array.from(new FormData(event.currentTarget)).map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value)
        setPage(1); setFilters(Object.fromEntries(entries))
      }}>
        <label>Search orders<input type="search" name="search" maxLength={120} placeholder="Order number, name, or email" /></label>
        <label>Order status<select name="status"><option value="">All</option>{orderStatuses.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
        <label>Payment status<select name="payment"><option value="">All</option>{paymentStatuses.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
        <label>Delivery method<select name="method"><option value="">All</option><option value="SHIPPING">Shipping</option><option value="PICKUP">Pickup</option></select></label>
        <label>From date (UTC)<input type="date" name="from" /></label><label>Through date (UTC)<input type="date" name="to" /></label>
        <button type="submit">Apply filters</button>
      </form>
      <AdminFeedback loading={list.isPending} error={list.error} retry={() => void list.refetch()} />
      {list.data?.items.length === 0 && <p>No orders match these filters.</p>}
      {!!list.data?.items.length && <div className={styles.tableWrap}><table>
        <thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Delivery</th><th>Status</th><th>Payment</th><th>Total</th><th>Details</th></tr></thead>
        <tbody>{list.data.items.map((row) => <tr key={row.id}>
          <th scope="row">{row.number}</th><td>{row.fullName}<br />{row.email}</td><td>{displayReceived(row.createdAt)}</td><td>{statusLabel(row.method)}</td>
          <td><StatusBadge status={row.status} /></td><td><StatusBadge status={row.paymentStatus} /></td><td>{dollars.format(row.totalCents / 100)}</td>
          <td><button type="button" onClick={() => setId(row.id)} aria-label={`View order ${row.number}`}>View</button></td>
        </tr>)}</tbody>
      </table></div>}
      {list.data && <ShopPagination page={page} total={list.data.total} onPage={setPage} />}
    </section>
    {id && <AdminFeedback loading={detail.isPending} error={detail.error} retry={() => void detail.refetch()} />}
    {detail.data && <OrderDetails key={id} order={detail.data} />}
  </>
}
