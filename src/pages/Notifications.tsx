import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { Bell, CalendarDays, Check, CheckCheck, ChevronRight, ClipboardList, Images, MessageCircle, Package, Sparkles, UploadCloud, type LucideIcon } from 'lucide-react'
import { messageDate } from '../components/ConversationThread'
import { useAuth } from '../context/AuthContext'
import { authErrorMessage } from '../services/api/auth'
import { getNotifications, notificationsKey, readNotification, type NotificationFilter, type NotificationItem } from '../services/api/messaging'
import { rowsPerPage } from './admin/AdminUi'
import history from '../components/VisitHistory.module.scss'
import actions from './admin/AdminWorkspace.module.scss'
import styles from './Notifications.module.scss'

type NotificationPresentation = { icon: LucideIcon; title?: string; description: string }
const presentations: Record<string, NotificationPresentation> = {
  PATIENT_MESSAGE: { icon: MessageCircle, title: 'New Private Message', description: 'Open Messages to read it securely.' },
  VISIT_PUBLISHED: { icon: ClipboardList, title: 'Treatment History Updated', description: 'A visit record is available in your portal.' },
  SKINCARE_PLAN_PUBLISHED: { icon: Sparkles, title: 'Skincare Plan Updated', description: 'Your clinic has shared a skincare plan.' },
  PRIVATE_PHOTO_PUBLISHED: { icon: Images, title: 'New Progress Photo', description: 'View the photo in your private progress timeline.' },
  PATIENT_PHOTO_SUBMITTED: { icon: UploadCloud, title: 'Patient Photo Submitted', description: 'A submission is ready for private review.' },
  APPOINTMENT_CONFIRMED: { icon: CalendarDays, title: 'Appointment Confirmed', description: 'See the update in My Appointments.' },
  APPOINTMENT_CANCELLED: { icon: CalendarDays, title: 'Appointment Canceled', description: 'See the update in My Appointments.' },
  APPOINTMENT_UPDATED: { icon: CalendarDays, title: 'Appointment Updated', description: 'The status of an appointment has changed.' },
}
const fallback = { icon: Bell, description: 'An update from Viva Derma.' }
const orderFallback = { icon: Package, description: 'An update about an order.' }

const tabs: { value: NotificationFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'read', label: 'Read' },
]
const emptyCopy = {
  all: ['No notifications yet', 'New updates from Viva Derma will appear here.'],
  unread: ['You’re all caught up', 'There are no unread notifications.'],
  read: ['No read notifications', 'Notifications you mark as read will appear here.'],
}

function NotificationCard({ item, busy, mark, open }: {
  item: NotificationItem; busy: boolean; mark: () => void; open: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const { icon: Icon, title = item.text, description }: NotificationPresentation =
    presentations[item.type] ?? (item.type.startsWith('ORDER_') ? orderFallback : fallback)
  const unread = !item.readAt
  const details = <>
    <span className={styles.icon}><Icon size={19} strokeWidth={1.7} aria-hidden="true" /></span>
    <span className={styles.details}>
      <span className={styles.title}>{unread && <span className={styles.dot}><span className={styles.hidden}>Unread </span></span>}{title}</span>
      <span className={styles.description}>{description}</span>
    </span>
    <time dateTime={item.createdAt}>{messageDate(item.createdAt)}</time>
    {item.href && <ChevronRight className={styles.chevron} size={17} aria-hidden="true" />}
  </>

  return <li className={styles.card} data-unread={unread}>
    {item.href ? <Link className={styles.cardContent} to={item.href} onClick={open}>{details}</Link>
      : unread ? <button type="button" className={styles.cardContent} aria-label={`${title}. Mark as read`} disabled={busy} onClick={mark}>{details}</button>
        : <div className={styles.cardContent}>{details}</div>}
    {unread && item.href && <button type="button" className={styles.mark} title="Mark as read"
      aria-label={`Mark as read: ${title}`} disabled={busy} onClick={mark}><Check size={18} aria-hidden="true" /></button>}
  </li>
}

function NotificationList({ userId }: { userId: string }) {
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<NotificationFilter>('all')
  const currentFilter = useRef<HTMLButtonElement>(null)
  const locking = useRef(false)
  const client = useQueryClient()
  const navigate = useNavigate()
  const key = [...notificationsKey, userId]
  const query = useQuery({
    queryKey: [...key, 'list', filter, page],
    queryFn: ({ signal }) => getNotifications(userId, page, rowsPerPage, signal, filter),
    refetchInterval: 20_000, refetchIntervalInBackground: false, retry: false,
  })
  const badge = useQuery({
    queryKey: [...key, 'badge'],
    queryFn: ({ signal }) => getNotifications(userId, 1, 1, signal),
    staleTime: 20_000, retry: false,
  })
  const unread = query.data?.unread ?? badge.data?.unread
  const update = useMutation({
    mutationFn: (id?: string) => readNotification(userId, id),
    onSuccess: () => {
      client.removeQueries({ queryKey: [...key, 'list'], type: 'inactive' })
      return client.invalidateQueries({ queryKey: key })
    },
  })
  const total = query.data?.total
  const pages = Math.max(1, Math.ceil((total ?? 0) / rowsPerPage))

  useEffect(() => {
    if (total !== undefined && page > pages) setPage(pages)
  }, [page, pages, total])

  async function mark(id: string | undefined, href?: string) {
    if (locking.current) return
    locking.current = true
    const trigger = document.activeElement
    try {
      await update.mutateAsync(id)
      if (href) navigate(href)
      else if (document.activeElement === trigger || document.activeElement === document.body) currentFilter.current?.focus()
    } catch {
      // The mutation's error message stays on the page for retry.
    } finally {
      locking.current = false
    }
  }

  function open(event: MouseEvent<HTMLAnchorElement>, item: NotificationItem) {
    if (item.readAt || !item.href) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      void mark(item.id)
      return
    }
    event.preventDefault()
    void mark(item.id, item.href)
  }

  return <section className={styles.page}>
    <header className={history.header}>
      <div><h1>Notifications</h1>
        <p>Keep up with updates from Viva Derma.</p></div>
      <button type="button" className={actions.secondary} disabled={!unread || update.isPending} onClick={() => void mark(undefined)}>
        <CheckCheck size={18} aria-hidden="true" /> Mark all as read
      </button>
    </header>
    <div className={styles.toolbar}>
      <div className={styles.filters} role="group" aria-label="Filter notifications">
        {tabs.map(({ value, label }) => <button key={value} type="button" aria-pressed={filter === value}
          ref={filter === value ? currentFilter : undefined} onClick={() => { if (value !== filter) { setPage(1); setFilter(value) } }}>{label}</button>)}
      </div>
      {unread !== undefined && <span className={styles.count} role="status">{unread} unread</span>}
    </div>
    {update.isError && <p className={styles.error} role="alert">{authErrorMessage(update.error, 'Could not mark notifications as read. Try again.')}</p>}
    {query.isPending && <div className={styles.feedback} role="status">Loading notifications…</div>}
    {query.isError && <div className={styles.feedback} role="alert">
      {authErrorMessage(query.error, 'Could not load notifications.')}
      <button type="button" className={actions.secondary} onClick={() => void query.refetch()}>Try again</button>
    </div>}
    {query.data && query.data.items.length === 0 && <div className={history.empty}>
      <span className={history.icon}><Bell size={22} aria-hidden="true" /></span>
      <h3>{emptyCopy[filter][0]}</h3><p>{emptyCopy[filter][1]}</p>
    </div>}
    {query.data && query.data.items.length > 0 && <ul className={styles.list} aria-label="Notifications">
      {query.data.items.map((item) => <NotificationCard key={item.id} item={item} busy={update.isPending}
        mark={() => void mark(item.id)} open={(event) => open(event, item)} />)}
    </ul>}
    {pages > 1 && <nav className={styles.pagination} aria-label="Notification pages">
      <button className={actions.secondary} type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {pages}</span>
      <button className={actions.secondary} type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
    </nav>}
  </section>
}

export function Notifications() {
  const { user } = useAuth()
  return user ? <NotificationList key={user.id} userId={user.id} /> : null
}
