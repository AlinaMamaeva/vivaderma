import { retryQuery } from '../../services/api/client'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Package, Search, ShoppingBag, Truck } from 'lucide-react'
import { adminOrdersKey, getAdminOrder, getAdminOrders, orderStatuses, paymentStatuses } from '../../services/api/orders'
import { AdminFeedback, displayReceived, statusLabel } from './AdminUi'
import { Badge, money, OrderDetails } from './OrderDetails'
import admin from './AdminPages.module.scss'
import ui from './Orders.module.scss'

const limit = 12
const initial = { search: '', status: '', payment: '', method: '', from: '', to: '' }
const metrics = [
  ['all', 'Total orders', ShoppingBag], ['awaitingPayment', 'Awaiting payment', Clock3],
  ['fulfillment', 'In fulfillment', Truck], ['completed', 'Completed', CheckCircle2],
] as const

export function AdminOrders() {
  const [params, setParams] = useSearchParams()
  const id = params.get('order')
  const [filters, setFilters] = useState(() => params.get('status') === 'FULFILLMENT'
    ? { ...initial, status: 'FULFILLMENT' }
    : params.get('payment') === 'PAID' ? { ...initial, payment: 'PAID' } : initial)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const invalid = !!filters.to && filters.from > filters.to
  const active = Object.values(filters).some(Boolean)
  const list = useQuery({
    queryKey: [...adminOrdersKey, filters, page],
    queryFn: ({ signal }) => getAdminOrders({
      ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), page, limit,
    }, signal),
    enabled: !id && !invalid, refetchInterval: 60_000, retry: retryQuery(1),
  })
  const detail = useQuery({
    queryKey: [...adminOrdersKey, 'detail', id], queryFn: ({ signal }) => getAdminOrder(id!, signal),
    enabled: !!id, refetchInterval: 60_000, retry: retryQuery(1),
  })
  const data = list.data
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / limit))

  useEffect(() => {
    if (filters.search === search.trim()) return
    const timer = window.setTimeout(() => {
      setPage(1)
      setFilters(current => ({ ...current, search: search.trim() }))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [search, filters.search])
  useEffect(() => {
    if (data && page > pages) setPage(pages)
  }, [data, page, pages])
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [id, page])

  function apply(changes: Partial<typeof initial>) {
    setPage(1)
    setFilters(current => ({ ...current, search: search.trim(), ...changes }))
  }
  function clear() {
    setSearch('')
    apply(initial)
  }
  if (id) return <div className={ui.page}>
    <button className={ui.back} onClick={() => setParams({}, { replace: true })}><ArrowLeft size={17} />Back to Orders</button>
    <AdminFeedback loading={detail.isPending} error={detail.error} retry={() => void detail.refetch()} />
    {detail.data && !detail.error && <OrderDetails key={id} order={detail.data} />}
  </div>

  return <div className={ui.page}>
    <h1 className={admin.heading}>Orders</h1>
    <p className={ui.subtitle}>Review payments, prepare shipments and manage local pickups.</p>
    <dl className={ui.metrics}>{metrics.map(([key, label, Icon]) => <div key={key}>
      <dt><Icon size={21} aria-hidden="true" />{label}</dt><dd>{data?.stats[key] ?? '—'}</dd>
    </div>)}</dl>
    <section className={ui.panel} aria-label="Order management">
      <div className={ui.tabs} role="group" aria-label="Order status">
        {['', 'FULFILLMENT', ...orderStatuses].map(status => <button key={status} aria-pressed={filters.status === status}
          onClick={() => apply({ status })}>{status === 'FULFILLMENT' ? 'Orders to Fulfill' : status ? statusLabel(status) : 'All orders'}</button>)}
      </div>
      <form className={ui.filters} role="search" onSubmit={event => { event.preventDefault(); apply({}) }}>
        <label className={ui.search}>Search orders
          <span><Search size={17} aria-hidden="true" /><input name="search" type="search" maxLength={120} placeholder="Order number, name or email"
            value={search} onChange={event => setSearch(event.target.value)} /></span>
        </label>
        <label>Payment status<select name="payment" value={filters.payment} onChange={event => apply({ payment: event.target.value })}>
          <option value="">All payments</option>{paymentStatuses.map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
        </select></label>
        <label>Delivery method<select name="method" value={filters.method} onChange={event => apply({ method: event.target.value })}>
          <option value="">All methods</option><option value="SHIPPING">Shipping</option><option value="PICKUP">Local pickup</option>
        </select></label>
        <label>From date (UTC)<input type="date" name="from" value={filters.from} onInput={event => apply({ from: event.currentTarget.value })}
          onBlur={event => { if (event.currentTarget.value !== filters.from) apply({ from: event.currentTarget.value }) }} /></label>
        <label>Through date (UTC)<input type="date" name="to" value={filters.to} aria-invalid={invalid} onInput={event => apply({ to: event.currentTarget.value })}
          onBlur={event => { if (event.currentTarget.value !== filters.to) apply({ to: event.currentTarget.value }) }} /></label>
        <button type="button" onClick={clear} disabled={!active && !search}>Clear Filters</button>
      </form>
      {invalid ? <p role="alert">Choose an end date on or after the start date.</p> : <>
        <AdminFeedback loading={list.isPending} error={list.error} retry={() => void list.refetch()} />
        {data && !list.error && <>
          {!data.items.length ? <div className={ui.empty} role="status">
            <Package size={42} strokeWidth={1.35} aria-hidden="true" />
            <h2>{data.stats.all ? 'No matching orders' : 'No orders yet'}</h2>
            <p>{data.stats.all ? 'Try a different search or clear your filters.' : 'New orders will appear here when customers check out.'}</p>
            {active && <button onClick={clear}>Show all orders</button>}
          </div> : <>
            <p className={ui.count} role="status">{data.total} {data.total === 1 ? 'order' : 'orders'}</p>
            <table className={ui.results} aria-label="Orders">
              <thead><tr>{['Order', 'Customer', 'Date', 'Total', 'Payment', 'Delivery', 'Order status', 'Action'].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
              <tbody>{data.items.map(row => <tr key={row.id}>
                <th scope="row">{row.number}</th>
                <td data-label="Customer"><div>{row.fullName}<small>{row.email}</small></div></td>
                <td data-label="Date"><time dateTime={row.createdAt}>{displayReceived(row.createdAt)}</time></td>
                <td data-label="Total"><strong>{money(row.totalCents)}</strong></td>
                <td data-label="Payment"><Badge value={row.paymentStatus} /></td>
                <td data-label="Delivery">{row.method === 'PICKUP' ? 'Local pickup' : 'Shipping'}</td>
                <td data-label="Order status"><Badge value={row.status} /></td>
                <td><button aria-label={`View Details for ${row.number}`} onClick={() => setParams({ order: row.id })}>View Details<ChevronRight size={15} /></button></td>
              </tr>)}</tbody>
            </table>
            {pages > 1 && <nav className={ui.pager} aria-label="Order pages">
              <button disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16} />Previous</button>
              <span>Page {page} of {pages}</span>
              <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next<ChevronRight size={16} /></button>
            </nav>}
          </>}
        </>}
      </>}
    </section>
  </div>
}
