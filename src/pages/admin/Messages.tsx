import { AssistedTextarea } from '../../components/WritingAssistant'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { getAdminMessage, getAdminMessages, setMessageRead } from '../../services/api/admin'
import type { ReadStatus } from '../../types/admin'
import { AdminFeedback, displayReceived, Pagination, rowsPerPage, StatusBadge, UpdateFeedback, useAdminUpdate } from './AdminUi'
import styles from './AdminPages.module.scss'

export function AdminMessages() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<ReadStatus | ''>('')
  const [params, setParams] = useSearchParams()
  const openId = params.get('message')
  const filters = { page, limit: rowsPerPage, status: status || undefined }
  const query = useQuery({ queryKey: ['admin', 'messages', filters], queryFn: ({ signal }) => getAdminMessages(filters, signal) })
  const detail = useQuery({
    queryKey: ['admin', 'message', openId],
    queryFn: ({ signal }) => getAdminMessage(openId!, signal),
    enabled: Boolean(openId),
  })
  const update = useAdminUpdate(setMessageRead)

  return (
    <>
      <h1 className={styles.heading}>Contact Messages</h1>
      {openId && (
        <section className={styles.card} aria-label="Open contact message">
          <div className={styles.actions}>
            <button type="button" onClick={() => setParams({})}>Close message</button>
            {detail.data && (
              <button type="button" disabled={update.isPending} onClick={() => update.mutate({ id: detail.data.id, isRead: !detail.data.isRead })}>
                Mark as {detail.data.isRead ? 'unread' : 'read'}
              </button>
            )}
          </div>
          <AdminFeedback loading={detail.isPending} error={detail.error} retry={() => void detail.refetch()} />
          <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess} />
          {detail.data && (
            <>
              <h2>{detail.data.subject}</h2>
              <p>{detail.data.fullName} · <a href={`mailto:${detail.data.email}`}>{detail.data.email}</a></p>
              <p className={styles.muted}>{displayReceived(detail.data.createdAt)} · <StatusBadge status={detail.data.isRead ? 'READ' : 'UNREAD'} /></p>
              <p className={styles.message}>{detail.data.message}</p>
              <AssistedTextarea key={detail.data.id} scope={{ context: 'contact', id: detail.data.id }}
                label="Reply draft" maxLength={4000} rows={4} />
            </>
          )}
        </section>
      )}
      <section className={styles.card}>
        <div className={styles.filters}>
          <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value as ReadStatus | ''); setPage(1) }}>
            <option value="">All messages</option><option value="UNREAD">Unread</option><option value="READ">Read</option>
          </select></label>
        </div>
        <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
        {query.data && (
          <>
            {query.data.items.length === 0 ? <p>No messages match this filter.</p> : (
              <ul className={styles.list}>
                {query.data.items.map((item) => (
                  <li key={item.id}>
                    <button className={styles.messageLink} type="button" onClick={() => { update.reset(); setParams({ message: item.id }) }}>{item.subject} — {item.fullName}</button>
                    <span>{item.email} · {displayReceived(item.createdAt)}</span>
                    <StatusBadge status={item.isRead ? 'READ' : 'UNREAD'} />
                  </li>
                ))}
              </ul>
            )}
            <Pagination page={page} total={query.data.total} onPage={setPage} />
          </>
        )}
      </section>
    </>
  )
}
