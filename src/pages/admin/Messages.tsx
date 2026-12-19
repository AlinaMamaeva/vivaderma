import { retryQuery } from '../../services/api/client'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Inbox, Mail, MailOpen, Search, X } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ShopPagination } from '../../components/ShopPagination'
import { AssistedTextarea } from '../../components/WritingAssistant'
import { useModalDialog } from '../../hooks/useModalDialog'
import { getAdminMessage, getAdminMessages, setMessageRead } from '../../services/api/admin'
import type { AdminMessage, ReadStatus } from '../../types/admin'
import { AdminFeedback, displayReceived, UpdateFeedback } from './AdminUi'
import admin from './AdminPages.module.scss'
import ui from './Messages.module.scss'

const limit = 5
const groups = [
  { status: '', key: 'all', label: 'Total Messages', icon: Inbox },
  { status: 'UNREAD', key: 'unread', label: 'Unread', icon: Mail },
  { status: 'READ', key: 'read', label: 'Read', icon: MailOpen },
] as const

function Sender({ item }: { item: AdminMessage }) {
  const names = item.fullName.trim().split(/\s+/)
  const initials = [names[0], ...(names.length > 1 ? [names[names.length - 1]] : [])]
    .map(name => Array.from(name)[0]).join('').toUpperCase()
  return <div className={ui.sender}>
    <span className={ui.avatar} aria-hidden>{initials}</span>
    <div><strong>{item.fullName}</strong><span>{item.email}</span></div>
  </div>
}

function Status({ read }: { read: boolean }) {
  return <span className={ui.badge} data-read={read}>{read ? 'Read' : 'Unread'}</span>
}

function MessageDialog({ id, close }: { id: string; close: () => void }) {
  const dismiss = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, dismiss)
  const client = useQueryClient()
  const detail = useQuery({
    queryKey: ['admin', 'message', id], queryFn: ({ signal }) => getAdminMessage(id, signal), retry: retryQuery(1),
  })
  const item = detail.data
  const update = useMutation({
    mutationFn: setMessageRead,
    onSuccess: async (_, variables) => {
      const queryKey = ['admin', 'message', id]
      await client.cancelQueries({ queryKey })
      client.setQueryData<typeof item>(queryKey, previous => previous && { ...previous, isRead: variables.isRead })
      await Promise.all(['messages', 'dashboard'].map(key => client.invalidateQueries({ queryKey: ['admin', key] })))
    },
  })
  const locked = useRef(false)
  function toggle() {
    if (!item || locked.current || update.isPending) return
    locked.current = true
    update.mutate({ id, isRead: !item.isRead }, { onSettled: () => { locked.current = false } })
  }
  return <dialog ref={dialog} className={ui.dialog} aria-labelledby="contact-title"
    onCancel={event => { event.preventDefault(); if (!update.isPending) close() }}>
    <header>
      <h2 id="contact-title">{item?.subject ?? 'Contact message'}</h2>
      <button ref={dismiss} className={ui.close} aria-label="Close message" disabled={update.isPending} onClick={close}><X size={20} /></button>
    </header>
    <AdminFeedback loading={detail.isPending} error={detail.error} retry={() => void detail.refetch()} />
    {item && <>
      <Sender item={item} />
      <div className={ui.metadata}>
        <time dateTime={item.createdAt}>{displayReceived(item.createdAt)}</time>
        <Status read={item.isRead} />
      </div>
      <p className={ui.body}>{item.message}</p>
      <div className={ui.actions}>
        <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess} />
        <button className={ui.primary} disabled={update.isPending} onClick={toggle}>
          {item.isRead ? <Mail size={16} /> : <MailOpen size={16} />} Mark as {item.isRead ? 'Unread' : 'Read'}
        </button>
      </div>
      <details className={ui.draft}>
        <summary>Reply draft</summary>
        <p>Draft only. Closing this message discards the draft.</p>
        <AssistedTextarea scope={{ context: 'contact', id }} label="Your draft" maxLength={4000} rows={4} />
      </details>
    </>}
  </dialog>
}

export function AdminMessages() {
  const [page, setPage] = useState(1)
  const [params, setParams] = useSearchParams()
  const [status, setStatus] = useState<ReadStatus | ''>(params.get('status') === 'UNREAD' ? 'UNREAD' : '')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const openId = params.get('message')
  const inbox = useRef<HTMLElement>(null)
  const filters = { page, limit, status: status || undefined, search: search || undefined }
  const query = useQuery({
    queryKey: ['admin', 'messages', filters], queryFn: ({ signal }) => getAdminMessages(filters, signal),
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

  function filter(next: ReadStatus | '', text = input) {
    setStatus(next)
    setInput(text)
    setSearch(text.trim())
    setPage(1)
  }

  return <div className={ui.page}>
    <h1 className={admin.heading}>Contact Messages</h1>
    <p className={ui.subtitle}>Manage inquiries received through your website.</p>
    <dl className={ui.metrics}>
      {groups.map(({ key, label, icon: Icon }) => <div key={key}>
        <dt><Icon aria-hidden size={20} />{label}</dt><dd>{data?.stats[key] ?? '—'}</dd>
      </div>)}
    </dl>
    <section className={ui.inbox} ref={inbox} tabIndex={-1} aria-label="Contact inbox">
      <div className={ui.toolbar}>
        <div className={ui.tabs} role="group" aria-label="Filter messages">
          {groups.map(group => <button key={group.key} aria-pressed={group.status === status} onClick={() => filter(group.status)}>
            {group.status ? group.label : 'All Messages'} <span>({data?.tabs[group.key] ?? '…'})</span>
          </button>)}
        </div>
        <label className={ui.search}>
          <Search size={17} aria-hidden />
          <input type="search" aria-label="Search by sender name, email or subject" maxLength={120}
            placeholder="Search name, email or subject" value={input} onChange={event => setInput(event.target.value)} />
        </label>
      </div>
      <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {data && !query.error && (data.items.length ? <>
        <ul className={ui.list}>
          {data.items.map(item => <li className={ui.row} key={item.id} data-unread={!item.isRead}>
            <Sender item={item} />
            <div className={ui.copy}><strong>{item.subject}</strong><span>{item.preview}</span></div>
            <time dateTime={item.createdAt}>{displayReceived(item.createdAt)}</time>
            <Status read={item.isRead} />
            <button className={ui.view} aria-label={`View Message from ${item.fullName}`} onClick={() => setParams({ message: item.id })}>
              View Message <ChevronRight size={15} aria-hidden />
            </button>
          </li>)}
        </ul>
        {pages > 1 && <div className={ui.paging}>
          <span role="status">Showing {(page - 1) * limit + 1}–{(page - 1) * limit + data.items.length} of {data.total} messages</span>
          <ShopPagination numbered label="Message pages" pageSize={limit} page={page} total={data.total} onPage={next => {
            setPage(next)
            inbox.current?.focus({ preventScroll: true })
            inbox.current?.scrollIntoView({ block: 'start' })
          }} />
        </div>}
      </> : <div className={ui.empty} role="status">
        <Mail size={34} strokeWidth={1.5} aria-hidden />
        <h2>{!data.stats.all ? 'No messages yet' : search ? 'No matching messages' : status === 'UNREAD' ? 'No unread messages' : 'No read messages'}</h2>
        {!data.stats.all ? <p>Website inquiries will appear here.</p> :
          <button className={ui.view} onClick={() => filter('', '')}>View all messages</button>}
      </div>)}
    </section>
    {openId && <MessageDialog key={openId} id={openId} close={() => setParams({}, { replace: true })} />}
  </div>
}
