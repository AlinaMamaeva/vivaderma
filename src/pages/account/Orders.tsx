import { useRef, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, ImageOff, ShoppingBag } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router'
import { OrderAddress } from '../../components/OrderAddressFields'
import { ShopPagination } from '../../components/ShopPagination'
import { useAuth } from '../../context/AuthContext'
import { getMyOrder, getMyOrders, ordersPageSize, type CustomerOrder, type CustomerDetails } from '../../services/api/orders'
import { dollars, productImageUrl } from '../../services/api/shop'
import s from './Orders.module.scss'

const labels = {
  PENDING_PAYMENT: 'Awaiting payment', CONFIRMED: 'Confirmed', PROCESSING: 'Processing',
  READY_FOR_PICKUP: 'Ready for pickup', SHIPPED: 'Shipped', COMPLETED: 'Completed',
  CANCELLED: 'Cancelled', EXPIRED: 'Expired', PAID: 'Paid', UNPAID: 'Unpaid',
  FAILED: 'Payment failed', REFUNDED: 'Refunded',
}
const money = (cents: number) => dollars.format(cents / 100)
const date = (value: string) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

function paymentLabel({ payment, paymentStatus }: CustomerOrder) {
  if (payment && payment.refundedCents > 0 && payment.refundedCents < payment.amountCents) return 'Partially refunded'
  return labels[paymentStatus]
}

function Badges({ order }: { order: CustomerOrder }) {
  return <div className={s.badges}>
    <span data-status={order.paymentStatus}>Payment · {paymentLabel(order)}</span>
    <span data-status={order.status}>Order · {labels[order.status]}</span>
  </div>
}

function Product({ item, details }: { item: CustomerOrder['items'][number]; details: boolean }) {
  const image = item.product.images[0]
  const src = image && productImageUrl(image)
  const [failed, setFailed] = useState<string>()
  return <li className={s.product}>
    <span className={s.thumb}>{src && src !== failed
      ? <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} />
      : <ImageOff size={18} aria-hidden />}</span>
    <div>{item.name}<small>Qty {item.quantity}{details && ' × ' + money(item.unitPriceCents)}</small></div>
    {details && <strong>{money(item.lineTotalCents)}</strong>}
  </li>
}

function Products({ order, details = false }: { order: CustomerOrder; details?: boolean }) {
  return <ul className={s.products}>{order.items.map((item, index) =>
    <Product key={index} item={item} details={details} />)}</ul>
}

function Progress({ order }: { order: CustomerDetails }) {
  const closed = order.status === 'CANCELLED' || order.status === 'EXPIRED'
  const steps = closed ? ['Order placed', labels[order.status]] :
    ['Order placed', order.status === 'PENDING_PAYMENT' ? 'Awaiting payment' : 'Confirmed',
      'Processing', order.method === 'PICKUP' ? 'Ready for pickup' : 'Shipped', 'Completed']
  const current = steps.indexOf(labels[order.status])
  return <ol className={s.progress}>{steps.map((step, i) =>
    <li key={step} aria-current={i === current ? 'step' : undefined} data-reached={i <= current}>
      <span>{i < current || order.status === 'COMPLETED' ? <Check size={14} aria-hidden /> : i + 1}</span>{step}
    </li>)}</ol>
}

function Feedback({ error, retry }: { error: Error | null; retry: () => void }) {
  return <div className={s.empty} role="status">{error
    ? <><p>We couldn’t load your order information. Check that you’re signed into the right account.</p>
      <button className={s.button} onClick={retry}>Try again</button></>
    : 'Loading your order information…'}</div>
}

function Details({ id, back }: { id: string; back: string }) {
  const { user } = useAuth()
  const query = useQuery({ queryKey: ['account', user?.id, 'order', id], queryFn: ({ signal }) => getMyOrder(id, signal), refetchInterval: 60_000 })
  const order = query.data
  const pickup = order?.method === 'PICKUP'
  const payment = order?.payment
  return <>
    <Link className={s.back} to={back}><ArrowLeft size={16} /> My Orders</Link>
    {!order ? <Feedback error={query.error} retry={query.refetch} /> : <>
      <h1>Order {order.number}</h1>
      <p>Placed {date(order.createdAt)}</p>
      <Badges order={order} />
      <section className={s.card}><h2>Order progress</h2><Progress order={order} /></section>
      <div className={s.columns}>
        <section className={s.card}>
          <h2>Order summary</h2>
          <Products order={order} details />
          <dl>
            <div><dt>Subtotal</dt><dd>{money(order.subtotalCents)}</dd></div>
            <div><dt>{pickup ? 'Local pickup' : 'Shipping'}</dt><dd>{order.shippingCents ? money(order.shippingCents) : 'FREE'}</dd></div>
            <div><dt>Taxes</dt><dd>{money(order.taxCents)}</dd></div>
            <div className={s.total}><dt>Total</dt><dd>{money(order.totalCents)}</dd></div>
          </dl>
        </section>
        <div>
          <section className={s.card}>
            <h2>{pickup ? 'Local pickup' : 'Shipping'}</h2>
            {!pickup && order.address && <OrderAddress address={order.address} />}
            {pickup && <p>Pickup details will be provided directly by Viva Derma after your order is placed.</p>}
            {!pickup && order.carrier && <p>Carrier · {order.carrier}</p>}
            {!pickup && order.tracking && <p>Tracking number<br /><strong>{order.tracking}</strong></p>}
          </section>
          <section className={s.card}>
            <h2>Payment</h2>
            <p>{paymentLabel(order)}</p>
            {payment?.paidAt && <p>Paid {money(payment.amountCents)} on {date(payment.paidAt)}</p>}
            {!!payment?.refundedCents && <p>{payment.refundedCents < payment.amountCents ? 'Partial refund' : 'Full refund'} · {money(payment.refundedCents)}</p>}
            {payment && payment.refundedCents > 0 && payment.refundedCents < payment.amountCents &&
              <p>Remaining paid amount · {money(payment.amountCents - payment.refundedCents)}</p>}
          </section>
        </div>
      </div>
    </>}
  </>
}

const tabs = { all: 'All Orders', active: 'Active Orders', past: 'Past Orders' }

export function MyOrders() {
  const { user } = useAuth()
  const heading = useRef<HTMLHeadingElement>(null)
  const { orderId } = useParams()
  const [params, setParams] = useSearchParams()
  const filter = params.get('group')
  const group = filter === 'active' || filter === 'past' ? filter : undefined
  const requested = Number(params.get('page'))
  const page = Number.isInteger(requested) && requested > 0 && requested <= 100000 ? requested : 1
  // Use each group's paginated total and reuse its first page when switching tabs.
  const groups = [undefined, 'active', 'past'] as const
  const results = useQueries({
    queries: groups.map(filterGroup => {
      const requestedPage = group === filterGroup ? page : 1
      return {
        queryKey: ['account', user?.id, 'orders', filterGroup, requestedPage, ordersPageSize],
        enabled: !orderId,
        queryFn: ({ signal }: { signal: AbortSignal }) => getMyOrders(requestedPage, signal, filterGroup),
        refetchInterval: 60_000,
      }
    }),
  })
  const query = results[groups.indexOf(group)]
  const total = results[0].data?.total
  const search = params.size ? '?' + params.toString() : ''
  if (orderId) return <div className={s.orders}><Details id={orderId} back={'/account/orders' + search} /></div>
  return <div className={s.orders}>
    <h1 ref={heading} tabIndex={-1} className={s.heading}>My Orders {total !== undefined && <span className={s.count}>{total}</span>}</h1>
    <p>Track your deliveries and pickups, or revisit a past purchase.</p>
    <nav aria-label="Filter orders" className={s.tabs}>
      {Object.entries(tabs).map(([key, label], index) => <button key={key} aria-pressed={key === (group ?? 'all')}
        onClick={() => setParams(key === 'all' ? {} : { group: key })}>{label} ({results[index].data?.total ?? '…'})</button>)}
    </nav>
    {!query.data && <Feedback error={query.error} retry={query.refetch} />}
    {query.data?.items.length === 0 && <div className={s.empty}>
      <ShoppingBag size={36} strokeWidth={1.4} aria-hidden />
      <h2>{page > 1 ? 'No orders on this page' : group ? 'No ' + group + ' orders' : 'No orders yet'}</h2>
      {group || page > 1 ? <button className={s.button} onClick={() => setParams({})}>View all orders</button>
        : <><p>Your purchases will appear here once you place an order.</p>
          <Link className={s.button} to="/shop">Explore the Shop <ArrowRight size={16} /></Link></>}
    </div>}
    {query.data?.items.map(order => <article key={order.id} className={s.card}>
      <header><div><h2>Order {order.number}</h2><small>{date(order.createdAt)}</small></div><Badges order={order} /></header>
      <Products order={order} />
      <footer><strong>Total · {money(order.totalCents)}</strong>
        <Link className={s.button} to={'/account/orders/' + order.id + search}>View Order <ArrowRight size={16} /></Link>
      </footer>
    </article>)}
    {query.data && query.data.items.length > 0 && <div className={s.paging}>
      <p className={s.range} role="status">
        Showing {(page - 1) * ordersPageSize + 1}–{(page - 1) * ordersPageSize + query.data.items.length} of {query.data.total} {query.data.total === 1 ? 'order' : 'orders'}
      </p>
      <ShopPagination label="Order pages" numbered pageSize={ordersPageSize} page={page} total={query.data.total}
      onPage={next => {
        setParams({ ...(group && { group }), page: String(next) })
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: 'start' })
      }} />
    </div>}
  </div>
}
