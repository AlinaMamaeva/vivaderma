import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OrderAddress } from '../../components/OrderAddressFields'
import { adminOrdersKey, setOrderStatus, type AdminOrder, type OrderStatus } from '../../services/api/orders'
import { adminShopKey, dollars, getAdminProducts, productImageUrl, shopPageSize } from '../../services/api/shop'
import { OrderPayment } from './OrderPayment'
import { OrderDialog } from './OrderDialog'
import { displayReceived, statusLabel } from './AdminUi'
import ui from './Orders.module.scss'

export const money = (amount: number) => dollars.format(amount / 100)
export function Badge({ value }: { value: string }) {
  return <span className={ui.badge} data-status={value}>{statusLabel(value)}</span>
}

function displayPhone(phone: string) {
  const match = phone.trim().match(/^(?:\+?1[ .-]?)?\(?([2-9]\d{2})\)?[ .-]?(\d{3})[ .-]?(\d{4})$/)
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone
}

// Order lines contain a snapshot SKU. Only the optional thumbnail comes from the catalog.
function OrderThumbnail({ sku }: { sku: string }) {
  const [failed, setFailed] = useState<string>()
  const { data: src } = useQuery({
    queryKey: [...adminShopKey, 'order-thumbnail', sku],
    enabled: !!sku,
    staleTime: 300_000,
    retry: false,
    queryFn: async ({ signal }) => {
      for (let page = 1; ; page++) {
        const { items, total } = await getAdminProducts({ search: sku, page }, signal)
        const match = items.find(product => product.sku === sku)
        if (match) return match.images[0] ? productImageUrl(match.images[0], true) : null
        if (!items.length || page * shopPageSize >= total) return null
      }
    },
  })
  return <span className={ui.thumbnail}>
    {src && src !== failed
      ? <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} />
      : <ImageOff size={19} aria-hidden="true" />}
  </span>
}

function nextStatus(order: AdminOrder): keyof typeof labels | undefined {
  if (order.status === 'PENDING_PAYMENT' && !order.payment && order.paymentStatus !== 'PAID' && Date.parse(order.expiresAt) > Date.now()) return 'CANCELLED'
  if (order.paymentStatus !== 'PAID') return undefined
  if (order.status === 'CONFIRMED') return 'PROCESSING'
  if (order.status === 'PROCESSING') return order.method === 'SHIPPING' ? 'SHIPPED' : 'READY_FOR_PICKUP'
  if (order.status === 'READY_FOR_PICKUP' || order.status === 'SHIPPED') return 'COMPLETED'
}

const labels = {
  PROCESSING: 'Start processing', SHIPPED: 'Mark as shipped', READY_FOR_PICKUP: 'Mark ready for pickup',
  COMPLETED: 'Complete order', CANCELLED: 'Cancel unpaid order',
}

import { useAuth } from '../../context/AuthContext'

export function OrderDetails({ order }: { order: AdminOrder }) {
  const restricted = useAuth().user?.staffRole === 'SHOP_MANAGER'
  const client = useQueryClient()
  const [confirm, setConfirm] = useState<OrderStatus>()
  const next = nextStatus(order)
  const action = useMutation({
    mutationFn: (payload: Parameters<typeof setOrderStatus>[1]) => setOrderStatus(order.id, payload),
    onSuccess: async () => {
      await Promise.all([adminOrdersKey, ['shop'], ['cart'], ['admin', 'shop']].map(queryKey => client.invalidateQueries({ queryKey })))
      setConfirm(undefined)
    },
  })
  const pickup = order.method === 'PICKUP'
  return <>
    <h1 className={ui.title}>Order <span>{order.number}</span></h1>
    <p className={ui.subtitle}>Placed {displayReceived(order.createdAt)}</p>
    <section className={ui.workflow} aria-label="Order status">
      <div>Payment <Badge value={order.paymentStatus} /></div>
      <div>Fulfillment <Badge value={order.status} /></div>
      {next && <button className={ui.primary} disabled={action.isPending}
        onClick={() => { action.reset(); setConfirm(next) }}>{labels[next]}</button>}
      {order.status === 'PENDING_PAYMENT' && <p>Fulfillment requires payment. Reservation expires {displayReceived(order.expiresAt)}.</p>}
      {action.isSuccess && <p role="status">Order updated to {statusLabel(order.status).toLowerCase()}.</p>}
    </section>
    <div className={ui.details}>
      <div className={ui.stack}>
        <section className={ui.panel}>
          <h2>Order summary</h2>
          <ul className={ui.items}>{order.items.map(item => <li key={item.sku}>
            <OrderThumbnail sku={item.sku} />
            <div><strong>{item.name}</strong><small>SKU {item.sku}</small><span>{item.quantity} × {money(item.unitPriceCents)}</span></div>
            <strong>{money(item.lineTotalCents)}</strong>
          </li>)}</ul>
          <dl className={ui.totals}>
            <div><dt>Subtotal</dt><dd>{money(order.subtotalCents)}</dd></div>
            <div><dt>{pickup ? 'Local pickup' : 'Shipping'}</dt><dd>{order.shippingCents === 0 ? 'FREE' : money(order.shippingCents)}</dd></div>
            <div><dt>Taxes</dt><dd>{money(order.taxCents)}</dd></div>
            <div><dt>Total</dt><dd>{money(order.totalCents)}</dd></div>
          </dl>
        </section>
        {restricted ? null : order.payment ? <OrderPayment status={order.paymentStatus} orderId={order.id} number={order.number} payment={order.payment} /> :
          <section className={ui.panel}><h2>Payment history</h2><p>No Stripe payment or refund records.</p></section>}
      </div>
      <div className={ui.stack}>
        <section className={ui.panel}>
          <h2>Customer</h2>
          <strong>{order.fullName}</strong><p>{order.email}<br />{displayPhone(order.phone)}</p>
          <h3>{pickup ? 'Local pickup' : 'Shipping address'}</h3>
          {order.address ? <OrderAddress address={order.address} /> : <p>No address recorded.</p>}
          {pickup && order.pickupInstructions && <p>{order.pickupInstructions}</p>}
          {order.instructions && <><h3>Customer instructions</h3><p>{order.instructions}</p></>}
          {order.tracking && <><h3>Tracking</h3><p>{order.carrier} · {order.tracking}</p></>}
        </section>
        <section className={ui.panel}>
          <h2>Order history</h2>
          <ol className={ui.timeline}>{order.history.map(event => <li key={event.id}>
            <strong>{statusLabel(event.status)} · {statusLabel(event.payment)}</strong>
            <small>{displayReceived(event.createdAt)}</small>
            <p>{event.reason}</p>
            {event.adminId && <small>Administrator {event.adminId}</small>}
          </li>)}</ol>
        </section>
      </div>
    </div>
    {next && confirm === next && <OrderDialog title={labels[next] + '?'} submit={next === 'CANCELLED' ? 'Confirm cancellation' : labels[next]}
      busy={action.isPending} error={action.error} onClose={() => setConfirm(undefined)}
      onSubmit={async form => {
        if (nextStatus(order) !== next) { await client.invalidateQueries({ queryKey: adminOrdersKey }); setConfirm(undefined); return }
        await action.mutateAsync({ status: next, reason: String(form.get('reason')).trim(),
          ...(next === 'SHIPPED' ? { tracking: String(form.get('tracking')).trim(), carrier: String(form.get('carrier')).trim() } : {}) })
      }}>
      <p>Order {order.number} · {order.fullName}</p>
      <p>{next === 'CANCELLED' ? 'This releases reserved stock and cannot be undone.' :
        `Change fulfillment from ${statusLabel(order.status).toLowerCase()} to ${statusLabel(next).toLowerCase()}. This will be recorded in order history.`}</p>
      {next === 'SHIPPED' && <>
        <label>Carrier<input name="carrier" required pattern=".*\S.*" maxLength={120} /></label>
        <label>Tracking number<input name="tracking" required pattern=".*\S.*" maxLength={120} /></label>
      </>}
    </OrderDialog>}
  </>
}
