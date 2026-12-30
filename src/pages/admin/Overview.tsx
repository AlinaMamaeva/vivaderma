import { retryQuery } from '../../services/api/client'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, CalendarCheck, CalendarDays, ChevronRight, Clock3, Mail, MessagesSquare,
  Package, PackagePlus, PhoneIncoming, ShoppingBag, TriangleAlert, UserPlus, Users,
} from 'lucide-react'
import type { NavigationGroup } from '../../layouts/DashboardShell'
import { Link, useOutletContext, type LinkProps } from 'react-router'
import { useAuth } from '../../context/AuthContext'
import { getAdminOverview } from '../../services/api/admin'
import type { AdminOverview as Overview } from '../../types/admin'
import { AdminFeedback, statusLabel } from './AdminUi'
import { dashboardDate, dashboardInstant } from './dashboardDates'
import admin from './AdminPages.module.scss'
import ui from './Overview.module.scss'

function DashboardLink(props: LinkProps) {
  return <Link {...props} state={{ from: '/admin' }} />
}

const clinic = [
  ['todayAppointments', "Today's Appointments", CalendarDays, '/admin/appointments'],
  ['pendingAppointments', 'Pending Appointments', Clock3, '/admin/appointments?status=PENDING'],
  ['registeredPatients', 'Registered Patients', Users, '/admin/patients?account=registered'],
  ['unreadMessages', 'Unread Contact Messages', Mail, '/admin/messages?status=UNREAD'],
  ['pendingCallbacks', 'Pending Callbacks', PhoneIncoming, '/admin/callbacks?status=PENDING'],
  ['unreadPatientMessages', 'Unread Patient Messages', MessagesSquare, '/admin/patient-messages?unread=true'],
] as const
const shop = [
  ['ordersToFulfill', 'Orders to Fulfill', ShoppingBag, '/admin/orders?status=FULFILLMENT'],
  ['activeProducts', 'Active Products', Package, '/admin/shop?status=ACTIVE'],
  ['lowStockProducts', 'Low Stock Products', TriangleAlert, '/admin/shop?stock=low'],
] as const
const actions = [
  ['Manage Appointments', CalendarCheck, '/admin/appointments'],
  ['Add Patient', UserPlus, '/admin/patients/new'],
  ['Add Product', PackagePlus, '/admin/shop?action=add'],
  ['Manage Orders', ShoppingBag, '/admin/orders'],
] as const

function DashboardTime({ value, format }: { value: unknown; format: Intl.DateTimeFormat }) {
  const instant = dashboardInstant(value)
  return instant ? <time dateTime={instant.toISOString()}>{format.format(instant)}</time> : <span>Time unavailable</span>
}

function DashboardContent({ overview, calendar }: { overview: Overview; calendar: ReturnType<typeof dashboardDate> }) {
  const { stats, schedule, messages, timeZone } = overview
  const { day, date, zone } = calendar
  const appointment = new Intl.DateTimeFormat('en-US', { timeZone, timeStyle: 'short' })
  const received = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const today = '/admin/appointments?date=' + day
  return <>
    <section aria-label="Clinic overview" className={ui.metrics}>
      {clinic.map(([key, label, Icon, path]) => <DashboardLink key={key} to={key === 'todayAppointments' ? today : path}>
        <span className={ui.icon}><Icon size={20} aria-hidden /></span>
        <span>{label}</span><strong>{stats[key] ?? '—'}</strong>
      </DashboardLink>)}
    </section>
    <section aria-labelledby="shop-overview">
      <h2 id="shop-overview">Shop Overview</h2>
      <div className={ui.metrics}>
        {shop.map(([key, label, Icon, path]) => <DashboardLink key={key} to={path}>
          <span className={ui.icon}><Icon size={20} aria-hidden /></span>
          <span>{label}</span><strong>{stats[key] ?? '—'}</strong>
        </DashboardLink>)}
      </div>
    </section>
    <div className={ui.panels}>
      <section className={ui.panel} aria-labelledby="schedule">
        <header>
          <h2 id="schedule">Today's Schedule</h2>
          <time dateTime={day}>{date} · {zone}</time>
        </header>
        {schedule.length ? <ul>{schedule.map((entry, index) => <li key={index}>
          <DashboardLink to={today} className={ui.visit}>
            <DashboardTime value={entry.startsAt} format={appointment} />
            <div><strong>{entry.clientName}</strong><small>{entry.treatment.name}</small></div>
            <span className={ui.badge} data-status={entry.status}>{statusLabel(entry.status)}</span>
          </DashboardLink>
        </li>)}</ul> : <div className={ui.empty}><CalendarDays aria-hidden />No appointments scheduled today.</div>}
        <DashboardLink to={today} className={ui.action}>View Appointments <ArrowRight size={15} aria-hidden /></DashboardLink>
      </section>
      <section className={ui.panel} aria-labelledby="recent">
        <header><h2 id="recent">Recent Messages</h2><p>Website contact inquiries</p></header>
        {messages.length ? <ul>{messages.map((item, index) => <li key={index}>
          <DashboardLink to="/admin/messages" className={ui.message}>
            <div><strong>{item.fullName}</strong><small>{item.subject}</small></div>
            <div className={ui.meta}>
              <DashboardTime value={item.createdAt} format={received} />
              <span className={ui.badge} data-status={item.isRead ? 'READ' : 'UNREAD'}>{item.isRead ? 'Read' : 'Unread'}</span>
            </div>
          </DashboardLink>
        </li>)}</ul> : <div className={ui.empty}><Mail aria-hidden />No contact messages yet.</div>}
        <DashboardLink to="/admin/messages" className={ui.action}>View Messages <ArrowRight size={15} aria-hidden /></DashboardLink>
      </section>
    </div>
  </>
}

// The restricted portal does not expose the full dashboard API.
export function BookingDashboard() {
  const { user } = useAuth()
  const groups = useOutletContext<NavigationGroup[]>()
  const links = groups.flatMap(group => group.items).filter(item => item.to !== '/admin')
  return <div className={ui.page}>
    <header className={ui.intro}>
      <h1 className={admin.heading}>Dashboard</h1>
      <p>Welcome back, {user?.fullName}!</p>
    </header>
    <section aria-labelledby="quick-actions">
      <h2 id="quick-actions">Quick Actions</h2>
      <div className={ui.actions}>
        {links.map(({ label, icon: Icon, to }) => <Link key={to} to={to}>
          <Icon size={19} aria-hidden />{label}<ChevronRight size={15} aria-hidden />
        </Link>)}
      </div>
    </section>
  </div>
}

export function AdminOverview() {
  const { user } = useAuth()
  const query = useQuery({
    queryKey: ['admin', 'dashboard', user?.id], queryFn: ({ signal }) => getAdminOverview(signal),
    refetchInterval: 60_000, retry: retryQuery(1),
  })
  const calendar = query.data && dashboardDate(query.data.asOf, query.data.timeZone)
  return <div className={ui.page}>
    <header className={ui.intro}>
      <h1 className={admin.heading}>Dashboard</h1>
      <p><strong>Welcome back, {user?.fullName}!</strong> Here's what's happening at your clinic today.</p>
      {calendar && <time dateTime={calendar.day}><CalendarDays size={17} aria-hidden />
        {calendar.date}
      </time>}
    </header>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data && calendar && !query.error && <DashboardContent overview={query.data} calendar={calendar} />}
    <section aria-labelledby="quick-actions">
      <h2 id="quick-actions">Quick Actions</h2>
      <div className={ui.actions}>
        {actions.map(([label, Icon, path]) => <DashboardLink key={label} to={path}>
          <Icon size={19} aria-hidden />{label}<ChevronRight size={15} aria-hidden />
        </DashboardLink>)}
      </div>
    </section>
  </div>
}
