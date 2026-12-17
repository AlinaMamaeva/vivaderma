import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getAdminCallbacks, setCallbackStatus } from '../../services/api/admin'
import type { CallbackStatus } from '../../types/admin'
import { AdminFeedback, displayReceived, Pagination, rowsPerPage, StatusBadge, statusLabel, UpdateFeedback, useAdminUpdate } from './AdminUi'
import styles from './AdminPages.module.scss'

const statuses: CallbackStatus[] = ['PENDING', 'IN_PROGRESS', 'COMPLETED']

export function AdminCallbacks() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<CallbackStatus | ''>('')
  const filters = { page, limit: rowsPerPage, status: status || undefined }
  const query = useQuery({ queryKey: ['admin', 'callbacks', filters], queryFn: ({ signal }) => getAdminCallbacks(filters, signal) })
  const update = useAdminUpdate(setCallbackStatus)

  return (
    <>
      <h1 className={styles.heading}>Callback Requests</h1>
      <section className={styles.card}>
        <div className={styles.filters}>
          <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value as CallbackStatus | ''); setPage(1) }}>
            <option value="">All requests</option>
            {statuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
          </select></label>
        </div>
        <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
        <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess} />
        {query.data && (
          <>
            {query.data.items.length === 0 ? <p>No callback requests match this filter.</p> : (
              <div className={styles.tableWrap} role="region" aria-label="Callback request table" tabIndex={0}>
                <table>
                  <thead><tr><th scope="col">Client</th><th scope="col">Contact</th><th scope="col">Received</th><th scope="col">Status</th><th scope="col">Update</th></tr></thead>
                  <tbody>
                    {query.data.items.map((item) => (
                      <tr key={item.id}>
                        <th scope="row">{item.name}</th>
                        <td><a href={`tel:${item.phone}`}>{item.phone}</a><br /><a href={`mailto:${item.email}`}>{item.email}</a></td>
                        <td>{displayReceived(item.createdAt)}</td>
                        <td><StatusBadge status={item.callbackStatus} /></td>
                        <td><select value={item.callbackStatus} aria-label={`Change status for ${item.name}`} disabled={update.isPending} onChange={(event) => update.mutate({ id: item.id, status: event.target.value as CallbackStatus })}>
                          {statuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
                        </select></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination page={page} total={query.data.total} onPage={setPage} />
          </>
        )}
      </section>
    </>
  )
}
