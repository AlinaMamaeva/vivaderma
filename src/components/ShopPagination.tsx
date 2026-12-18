import { ChevronLeft, ChevronRight } from 'lucide-react'
import { shopPageSize } from '../services/api/shop'
import styles from './ShopPagination.module.scss'

type PaginationProps = {
  label?: string
  page: number
  total: number
  pageSize?: number
  numbered?: boolean
  onPage: (page: number) => void
}

export function ShopPagination({ page, total, onPage, label = 'Product pages', pageSize = shopPageSize, numbered = false }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages === 1 && (numbered || page === 1)) return null
  const first = Math.max(1, Math.min(page - 1, pages - 2))
  return <nav aria-label={label} className={numbered ? styles.numbered : styles.pagination}>
    <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1}>{numbered && <ChevronLeft size={16} aria-hidden />}Previous</button>
    {numbered ? Array.from({ length: Math.min(3, pages) }, (_, i) => {
      const number = first + i
      return <button key={number} type="button" aria-label={`Page ${number}`}
        aria-current={number === page ? 'page' : undefined} onClick={() => onPage(number)}>{number}</button>
    }) : <span>Page {page} of {pages}</span>}
    <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages}>Next{numbered && <ChevronRight size={16} aria-hidden />}</button>
  </nav>
}
