import { retryQuery } from '../../services/api/client'
import { useSearchParams } from 'react-router'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ChevronRight, Clock3, Phone, PhoneIncoming, Search, X } from 'lucide-react'
import { ShopPagination } from '../../components/ShopPagination'
import { useModalDialog } from '../../hooks/useModalDialog'
import { getAdminCallbacks, setCallbackStatus } from '../../services/api/admin'
import type { AdminCallback, CallbackStatus } from '../../types/admin'
import { AdminFeedback, displayReceived, UpdateFeedback } from './AdminUi'
import admin from './AdminPages.module.scss'
import ui from './Messages.module.scss'
import styles from './Callbacks.module.scss'

const limit = 5
const statuses = [
  { key: 'PENDING', label: 'Pending', icon: Clock3 },
  { key: 'IN_PROGRESS', label: 'In Progress', icon: PhoneIncoming },
  { key: 'COMPLETED', label: 'Completed', icon: CheckCircle2 },
] as const
const groups = [{ key: 'all', label: 'All Requests', icon: Phone }, ...statuses] as const
type Filter = CallbackStatus | 'all'

function phoneLabel(phone: string) {
  const digits = phone.replace(/\D/g, '')
  const match = digits.match(/^1?(\d{3})(\d{3})(\d{4})$/)
  return match && (!phone.startsWith('+') || phone.startsWith('+1'))
    ? `(${match[1]}) ${match[2]}-${match[3]}` : phone
}

function Customer({ item }: { item: AdminCallback }) {
  const names = item.name.trim().split(/\s+/)
  const initials = [names[0], ...(names.length > 1 ? [names[names.length - 1]] : [])]
    .map(name => Array.from(name)[0]).join('').toUpperCase()
  return <div className={ui.sender}>
    <span className={ui.avatar} aria-hidden>{initials}</span>
    <div><strong>{item.name}</strong>{item.email && <span>{item.email}</span>}</div>
  </div>
}

function Badge({ status }: { status: CallbackStatus }) {
  return <span className={`${ui.badge} ${styles.status}`} data-status={status}>
    {statuses.find(group => group.key === status)?.label}
  </span>
}

function RequestDialog({ item, close }: { item: AdminCallback; close: () => void }) {
  const dismiss = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, dismiss)
  const [choice, setChoice] = useState(item.callbackStatus)
  const locked = useRef(false)
  const client = useQueryClient()
  const update = useMutation({
    mutationFn: setCallbackStatus,
    onSuccess: async () => {
      await Promise.all(['callbacks', 'dashboard'].map(key => client.invalidateQueries({ queryKey: ['admin', key] })))
      close()
    },
  })
  function confirm() {
    if (locked.current || update.isPending || choice === item.callbackStatus) return
    locked.current = true
    update.mutate({ id: item.id, status: choice }, { onSettled: () => { locked.current = false } })
  }
  return <dialog ref={dialog} className={ui.dialog} aria-labelledby="callback-title"
    onCancel={event => { event.preventDefault(); if (!update.isPending) close() }}>
    <header>
      <h2 id="callback-title">Callback request</h2>
      <button className={ui.close} aria-label="Close request" ref={dismiss} disabled={update.isPending} onClick={close}><X size={20} /></button>
    </header>
    <Customer item={item} />
    <dl className={styles.details}>
      <div><dt>Phone number</dt><dd>{item.phone}</dd></div>
      <div><dt>Received</dt><dd><time dateTime={item.createdAt}>{displayReceived(item.createdAt)}</time></dd></div>
      <div><dt>Current status</dt><dd><Badge status={item.callbackStatus} /></dd></div>
    </dl>
    <fieldset className={styles.choices} disabled={update.isPending}>
      <legend>Request status</legend>
      {statuses.map(({ key, label }) => <label key={key}>
        <input type="radio" name="status" checked={choice === key} onChange={() => { update.reset(); setChoice(key) }} />
        {label}
      </label>)}
    </fieldset>
    <p className={styles.note}>Changing the status won’t place a call or send a notification.</p>
    <UpdateFeedback pending={update.isPending} error={update.error} success={false} />
    <div className={ui.actions}>
      <button className={ui.view} onClick={close} disabled={update.isPending}>Cancel</button>
      <button className={ui.primary} disabled={choice === item.callbackStatus || update.isPending} onClick={confirm}>Confirm change</button>
    </div>
  </dialog>
}

export function AdminCallbacks() {
  const [page, setPage] = useState(1)
  const [params] = useSearchParams()
  const [status, setStatus] = useState<Filter>(params.get('status') === 'PENDING' ? 'PENDING' : 'all')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<AdminCallback | null>(null)
  const inbox = useRef<HTMLElement>(null)
  const filters = { page, limit, status: status === 'all' ? undefined : status, search: search || undefined }
  const query = useQuery({
    queryKey: ['admin', 'callbacks', filters], queryFn: ({ signal }) => getAdminCallbacks(filters, signal),
    retry: retryQuery(1), refetchInterval: 60_000,
  })
  const data = query.data
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / limit))

  useEffect(() => {
    if (input.trim() === search) return
    const timer = window.setTimeout(() => { setSearch(input.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(timer)
  }, [input, search])
  useEffect(() => {
    if (data && page > pages) setPage(pages)
  }, [data, page, pages])

  function filter(next: Filter, text = input) {
    setInput(text)
    setSearch(text.trim())
    setStatus(next)
    setPage(1)
  }

  return <div className={ui.page}>
    <h1 className={admin.heading}>Callback Requests</h1>
    <p className={ui.subtitle}>Manage callback requests received through your website.</p>
    <dl className={`${ui.metrics} ${styles.metrics}`}>
      {groups.map(({ key, label, icon: Icon }) => <div key={key}>
        <dt><Icon aria-hidden size={20} />{key === 'all' ? 'Total Requests' : label}</dt>
        <dd>{data?.stats[key] ?? '—'}</dd>
      </div>)}
    </dl>
    <section className={ui.inbox} ref={inbox} tabIndex={-1} aria-label="Callback inbox">
      <div className={`${ui.toolbar} ${styles.toolbar}`}>
        <div className={`${ui.tabs} ${styles.tabs}`} role="group" aria-label="Filter requests">
          {groups.map(({ key, label }) => <button key={key} aria-pressed={status === key} onClick={() => filter(key)}>
            {label} <span>({data?.tabs[key] ?? '…'})</span>
          </button>)}
        </div>
        <label className={ui.search}>
          <Search size={17} aria-hidden />
          <input type="search" aria-label="Search by name, phone or email" maxLength={120}
            placeholder="Search name, phone or email" value={input} onChange={event => setInput(event.target.value)} />
        </label>
      </div>
      <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {data && !query.error && (data.items.length ? <>
        <ul className={ui.list}>
          {data.items.map(item => <li className={styles.row} key={item.id} data-status={item.callbackStatus}>
            <Customer item={item} />
            <span className={styles.phone}><Phone size={15} aria-hidden />{phoneLabel(item.phone)}</span>
            <time dateTime={item.createdAt}>{displayReceived(item.createdAt)}</time>
            <Badge status={item.callbackStatus} />
            <button className={ui.view} aria-label={`View Request from ${item.name}`} onClick={() => setOpen(item)}>
              View Request <ChevronRight size={15} aria-hidden />
            </button>
          </li>)}
        </ul>
        {pages > 1 && <div className={ui.paging}>
          <span role="status">Showing {(page - 1) * limit + 1}–{(page - 1) * limit + data.items.length} of {data.total} requests</span>
          <ShopPagination numbered label="Request pages" pageSize={limit} page={page} total={data.total} onPage={next => {
            setPage(next)
            inbox.current?.focus({ preventScroll: true })
            inbox.current?.scrollIntoView({ block: 'start' })
          }} />
        </div>}
      </> : <div className={ui.empty} role="status">
        <Phone size={34} strokeWidth={1.5} aria-hidden />
        <h2>{!data.stats.all ? 'No callback requests yet' : search ? 'No matching requests' : 'No requests with this status'}</h2>
        {!data.stats.all ? <p>Website callback requests will appear here.</p> :
          <button className={ui.view} onClick={() => filter('all', '')}>View all requests</button>}
      </div>)}
    </section>
    {open && <RequestDialog item={open} close={() => setOpen(null)} />}
  </div>
}
