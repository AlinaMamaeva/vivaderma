import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { ShopPagination } from '../../components/ShopPagination'
import { useAuth } from '../../context/AuthContext'
import { getMyOrders } from '../../services/api/orders'
import { dollars } from '../../services/api/shop'
import { AdminFeedback, StatusBadge, displayReceived } from '../admin/AdminUi'
import styles from '../admin/AdminPages.module.scss'

export function MyOrders() {
  const { user } = useAuth()
  const [page, setPage] = useState(1)
  const query = useQuery({ queryKey: ['account', user?.id, 'orders', page], queryFn: ({ signal }) => getMyOrders(page, signal), refetchInterval: 60_000 })
  return <>
    <h1 className={styles.heading}>My Orders</h1>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data?.items.length === 0 && <p>You have no orders yet. <Link to="/shop">Browse the shop</Link></p>}
    {query.data?.items.map((order) => <section key={order.id} className={styles.card}>
      <h2>{order.number}</h2>
      <p>{displayReceived(order.createdAt)} · <strong>{dollars.format(order.totalCents / 100)}</strong></p>
      <p>Fulfillment <StatusBadge status={order.status} /> · Payment <StatusBadge status={order.paymentStatus} /></p>
      {order.payment?.paidAt && <p>Paid {dollars.format(order.payment.amountCents / 100)} on {displayReceived(order.payment.paidAt)}
        {order.payment.refundedCents > 0 && ` · Refunded ${dollars.format(order.payment.refundedCents / 100)}`}</p>}
      {order.payment && <p><Link to={`/checkout/payment/${order.id}`}>View payment</Link></p>}
      {order.tracking && <p>Tracking · {order.carrier} {order.tracking}</p>}
      <ul>{order.items.map((item, index) => <li key={index}>{item.quantity} × {item.name}</li>)}</ul>
    </section>)}
    {query.data && <ShopPagination page={page} total={query.data.total} onPage={setPage} />}
  </>
}
