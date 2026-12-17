import { shopPageSize } from '../services/api/shop'
import styles from './ShopPagination.module.scss'

export function ShopPagination({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / shopPageSize))
  if (pages === 1 && page === 1) return null
  return <nav aria-label="Product pages" className={styles.pagination}>
    <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1}>Previous</button>
    <span>Page {page} of {pages}</span>
    <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages}>Next</button>
  </nav>
}
