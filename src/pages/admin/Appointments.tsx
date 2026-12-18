import { useSearchParams } from 'react-router'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, CircleCheck, CircleX, Clock3, Search } from 'lucide-react'
import { getAdminAppointments } from '../../services/api/admin'
import type { AdminAppointment, AppointmentStats, AppointmentStatus } from '../../types/admin'
import { AdminFeedback, displayTime, Pagination, rowsPerPage, StatusBadge } from './AdminUi'
import { AppointmentDrawer, appointmentActions, type DrawerSelection } from './AppointmentDrawer'
import { AdminActionMenu, InitialsAvatar, WorkspaceMetrics } from './AdminWorkspace'
import styles from './AdminWorkspace.module.scss'

const statusFilters: { value: AppointmentStatus | ''; label: string }[] = [
  { value: '', label: 'All appointments' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
]

const metrics = [
  { key: 'total', label: 'Total appointments', Icon: CalendarDays },
  { key: 'pending', label: 'Pending', Icon: Clock3 },
  { key: 'confirmed', label: 'Confirmed', Icon: CircleCheck },
  { key: 'cancelled', label: 'Cancelled', Icon: CircleX },
] as const

function Metrics({ stats }: { stats: AppointmentStats | undefined }) {
  return <WorkspaceMetrics label="Clinic appointment totals" items={metrics.map(({ key, label, Icon }) =>
    ({ label, icon: Icon, value: stats?.[key], category: key }))} />
}

function RowMenu({ item, onSelect }: { item: AdminAppointment; onSelect: (selection: DrawerSelection) => void }) {
  return <AdminActionMenu label={`Actions for ${item.clientName}`} items={[
    { label: 'View details', onSelect: () => onSelect({ id: item.id }) },
    ...appointmentActions(item.status).map(({ action, label }) => ({
      label, destructive: action === 'CANCELLED', onSelect: () => onSelect({ id: item.id, action }),
    })),
  ]} />
}

function AppointmentTable({ items, timeZone, onSelect }: {
  items: AdminAppointment[]; timeZone: string; onSelect: (selection: DrawerSelection) => void
}) {
  const displayDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone })
  return <table className={styles.table} aria-label="Appointments" role="table">
    <thead role="rowgroup"><tr role="row">
      <th role="columnheader" scope="col">Client</th>
      <th role="columnheader" scope="col">Treatment</th>
      <th role="columnheader" scope="col">Date &amp; time</th>
      <th role="columnheader" scope="col">Status</th>
      <th role="columnheader" scope="col"><span className={styles.srOnly}>Actions</span></th>
    </tr></thead>
    <tbody role="rowgroup">{items.map((item) => <tr key={item.id} role="row">
      <th className={styles.clientCell} role="rowheader" scope="row">
        <button type="button" className={styles.clientButton} onClick={() => onSelect({ id: item.id })}>
          <InitialsAvatar name={item.clientName} />
          <span className={styles.truncate} title={item.clientName}>{item.clientName}</span>
        </button>
      </th>
      <td className={styles.treatmentCell} role="cell"><span className={styles.truncate} title={item.treatment.name}>{item.treatment.name}</span></td>
      <td className={styles.dateCell} role="cell"><time dateTime={item.startsAt}>
        <span>{displayDate.format(new Date(item.startsAt))}</span><span className={styles.muted}>{displayTime(item.startsAt, timeZone)}</span>
      </time></td>
      <td className={styles.statusCell} role="cell"><StatusBadge status={item.status} /></td>
      <td className={styles.actionCell} role="cell"><RowMenu item={item} onSelect={onSelect} /></td>
    </tr>)}</tbody>
  </table>
}

export function AdminAppointments() {
  const [params] = useSearchParams()
  const date = params.get('date') ?? ''
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<AppointmentStatus | ''>(params.get('status') === 'PENDING' ? 'PENDING' : '')
  const [from, setFrom] = useState(day)
  const [to, setTo] = useState(day)
  const [selection, setSelection] = useState<DrawerSelection>()
  const [toast, setToast] = useState<{ message: string }>()
  const filters = { page, limit: rowsPerPage, search: search || undefined, status: status || undefined, from: from || undefined, to: to || undefined }
  const invalidRange = !!from && !!to && from > to
  const filtered = Boolean(search || status || from || to)
  const query = useQuery({
    queryKey: ['admin', 'appointments', filters],
    queryFn: ({ signal }) => getAdminAppointments(filters, signal),
    enabled: !invalidRange,
  })
  const lastStats = useRef<AppointmentStats>(undefined)
  const data = query.data
  useEffect(() => {
    if (!data) return
    lastStats.current = data.stats
    const lastPage = Math.max(1, Math.ceil(data.total / rowsPerPage))
    if (page > lastPage) setPage(lastPage)
  }, [data, page])

  useEffect(() => {
    const value = searchInput.trim()
    if (value === search) return
    const timer = setTimeout(() => { setSearch(value); setPage(1) }, 300)
    return () => clearTimeout(timer)
  }, [searchInput, search])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  function clear() {
    setSearchInput('')
    setSearch('')
    setStatus('')
    setFrom('')
    setTo('')
    setPage(1)
  }

  return <div className={styles.page}>
    <header className={styles.pageHeader}>
      <h1>Appointments</h1>
      <p>Manage and organize clinic appointments.</p>
    </header>
    <Metrics stats={query.data?.stats ?? lastStats.current} />
    <section className={styles.card} aria-label="Appointment list">
      <div role="group" aria-label="Filter by status" className={styles.tabs}>
        {statusFilters.map(({ value, label }) => <button type="button" key={value} aria-pressed={status === value}
          onClick={() => { setStatus(value); setPage(1) }}>{label}</button>)}
      </div>
      <div className={styles.filters}>
        <label className={styles.search}>
          <span className={styles.srOnly}>Search appointments</span>
          <Search size={17} aria-hidden="true" />
          <input type="search" placeholder="Search appointments" value={searchInput} maxLength={120}
            onChange={(event) => setSearchInput(event.target.value)} />
        </label>
        <div className={styles.dateFilters} role="group" aria-label="Appointment date range">
          <label>From <input type="date" value={from} max={to || undefined}
            onChange={(event) => { setFrom(event.target.value); setPage(1) }} /></label>
          <label>To <input type="date" value={to} min={from || undefined}
            onChange={(event) => { setTo(event.target.value); setPage(1) }} /></label>
        </div>
        <button type="button" className={styles.clear} onClick={clear} disabled={!filtered && !searchInput}>Clear filters</button>
      </div>
      {invalidRange ? <p className={styles.feedback} role="alert">Choose an end date on or after the start date.</p>
        : <div className={styles.feedback}>
          <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
        </div>}
      {!invalidRange && query.data && <>
        <p className={styles.zone}>Clinic time · {query.data.timeZone}</p>
        {query.data.items.length === 0
          ? <div className={styles.empty}>
            <CalendarDays size={23} aria-hidden="true" />
            <h2>{filtered ? 'No matching appointments' : 'No appointments yet'}</h2>
            {filtered ? <button type="button" className={styles.secondary} onClick={clear}>Clear filters</button>
              : <p>New appointment requests will appear here.</p>}
          </div>
          : <AppointmentTable items={query.data.items} timeZone={query.data.timeZone} onSelect={setSelection} />}
        {query.data.total > rowsPerPage && <div className={styles.pagination}>
          <Pagination page={page} total={query.data.total} onPage={setPage} />
        </div>}
      </>}
    </section>
    {selection && <AppointmentDrawer key={selection.id} selection={selection} onClose={() => setSelection(undefined)}
      onSuccess={(message) => { setSelection(undefined); setToast({ message }) }} />}
    <div role="status" className={toast ? styles.toast : styles.srOnly}>
      {toast && <><CircleCheck size={19} aria-hidden="true" />{toast.message}</>}
    </div>
  </div>
}
