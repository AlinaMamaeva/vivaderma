import { ShopPagination } from '../../components/ShopPagination'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { authErrorMessage } from '../../services/api/auth'
import styles from './AdminPages.module.scss'

export const rowsPerPage = 10

export function AdminFeedback({ loading, error, retry }: { loading: boolean; error: Error | null; retry: () => void }) {
  if (loading) return <p role="status">Loading…</p>
  if (!error) return null
  return <p className={styles.error} role="alert">{authErrorMessage(error, 'Could not load this section.')} <button type="button" onClick={retry}>Try again</button></p>
}

export function Pagination({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  if (total <= rowsPerPage && page === 1) return null
  return <div className={styles.pagination}>
    <span role="status">{(page - 1) * rowsPerPage < total
      ? `Showing ${(page - 1) * rowsPerPage + 1}–${Math.min(page * rowsPerPage, total)} of ${total}`
      : 'No records on this page'}</span>
    <ShopPagination label="Record pages" page={page} pageSize={rowsPerPage} total={total} onPage={onPage} />
  </div>
}

export function statusLabel(status: string) {
  return status.toLowerCase().replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase())
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={styles.badge} data-status={status}>{statusLabel(status)}</span>
}

export function displayTime(value: string, timeZone: string, date = false) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone, timeStyle: 'short', ...(date ? { dateStyle: 'medium' } : {}),
  }).format(new Date(value))
}

export function displayReceived(value: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function useAdminUpdate<T>(update: (item: T) => Promise<void>, changesAvailability = false) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: update,
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ['admin'] })
      if (changesAvailability) await client.invalidateQueries({ queryKey: ['appointments', 'availability'] })
    },
  })
}

export function UpdateFeedback({ pending, error, success }: { pending: boolean; error: Error | null; success: boolean }) {
  if (error) return <p className={styles.error} role="alert">{authErrorMessage(error, 'Could not save this change.')}</p>
  if (pending || success) return <p role="status">{pending ? 'Saving…' : 'Changes saved.'}</p>
  return null
}
