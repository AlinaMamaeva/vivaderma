import { useHostedAI, useStoreAdmin, useHostedCare, usePaymentPreview, useShopPreview, useMessagingPreview, usePhotoPreview, useClinicalPreview, useBookingPreview, useStaffPortal } from '../context/ReleaseContext'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowUpRight, ChevronDown, Menu, PanelLeftClose, PanelLeftOpen, type LucideIcon,
} from 'lucide-react'
import { apiClient } from '../services/api/client'
import { Navigate, Link, matchPath, Outlet, useLocation } from 'react-router'
import { NotificationBell } from '../components/NotificationBell'
import { useAuth } from '../context/AuthContext'
import { AdminActionMenu, InitialsAvatar } from '../pages/admin/AdminWorkspace'
import { authErrorMessage } from '../services/api/auth'
import styles from './AdminShell.module.scss'

export type NavigationGroup = { label: string; items: readonly { label: string; to: string; icon: LucideIcon }[] }

export function DashboardShell({ area, groups }: { area: 'admin' | 'patient'; groups: readonly NavigationGroup[] }) {
  const patient = area === 'patient'
  const home = patient ? '/account' : '/admin'
  const roleLabel = patient ? 'Client' : 'Administrator'
  const navLabel = patient ? 'Client navigation' : 'Admin navigation'
  const navId = area + '-navigation'
  const booking = useBookingPreview()
  const clinical = useClinicalPreview()
  const ai = useHostedAI()
  const storeAdmin = useStoreAdmin()
  const shop = useShopPreview()
  const payments = usePaymentPreview()
  const hostedCare = useHostedCare()
  const communications = useMessagingPreview()
  const photos = usePhotoPreview()
  const staffOnly = useStaffPortal()
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  const role = user?.staffRole
  const destinations = role === 'CLINICIAN' ? ['appointments','patients','patient-messages','notifications']
    : role === 'RECEPTIONIST' ? ['appointments','messages','callbacks'] : role === 'SHOP_MANAGER' ? ['shop','orders'] : []
  const inPreview = (url: string) => patient
    ? (shop && url === '/account/orders') || (communications && ['/account/messages', '/account/notifications', '/account/sms'].includes(url)) || (photos && url === '/account/photos') || (clinical && ['/account/treatment-history', '/account/skincare-routine', '/account/daily-routine'].includes(url)) || ['/account', '/account/profile', '/account/appointments', '/account/security'].includes(url)
    : ((ai.text || ai.voice) && url === '/admin/writing') || (storeAdmin && ['/admin/shop', '/admin/settings/shipping'].includes(url)) || (payments && ['/admin/settings', '/admin/settings/shipping'].includes(url)) || (shop && ['/admin/shop', '/admin/orders'].includes(url)) || (communications && (['/admin/notifications', '/admin/sms', '/admin/patient-messages'].includes(url) || url.startsWith('/admin/patient-messages/'))) || (clinical && (url === '/admin/patients' || url.startsWith('/admin/patients/'))) || ['/admin', '/admin/appointments', '/admin/settings', '/admin/settings/schedule', '/admin/security'].includes(url)
  const allowed = (url: string) => !(hostedCare && url.endsWith('/sms')) && (!booking || inPreview(url)) && (staffOnly ? url === '/admin/security' : patient || role === 'OWNER' || ['security', ...destinations].includes(url.split('/')[2]))
  const visible = groups.map(group => ({ ...group, items: group.items.filter(item => allowed(item.to)) })).filter(group => group.items.length)
  useEffect(() => {
    if (patient) return
    let last = 0
    const activity = (event: Event) => {
      if (!event.isTrusted || document.hidden || Date.now() - last < 30000) return
      last = Date.now()
      void apiClient.post('/auth/staff/activity').catch(() => {})
    }
    window.addEventListener('pointerdown', activity)
    window.addEventListener('keydown', activity)
    return () => {
      window.removeEventListener('pointerdown', activity)
      window.removeEventListener('keydown', activity)
    }
  }, [patient, user?.id, role])
  const viewingNotifications = Boolean(matchPath(home + '/notifications', pathname))
  const activeDestination = viewingNotifications ? undefined : groups
    .flatMap(({ items }) => items)
    .filter(({ to }) => matchPath({ path: to, end: to === home }, pathname))
    .sort((a, b) => b.to.length - a.to.length)[0]?.to
  const mobileToggle = useRef<HTMLButtonElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { setMobileOpen(false) }, [pathname])

  async function signOut() {
    setSigningOut(true)
    setError('')
    try {
      await logout()
    } catch (failure) {
      setError(authErrorMessage(failure, 'Could not sign out. Please try again.'))
    } finally {
      setSigningOut(false)
    }
  }

  return <div className={styles.shell} data-area={area} data-collapsed={collapsed} data-mobile-open={mobileOpen} data-notifications={viewingNotifications}>
    <aside className={styles.sidebar} onKeyDown={(event) => {
      if (event.key === 'Escape' && mobileOpen) {
        event.preventDefault()
        setMobileOpen(false)
        mobileToggle.current?.focus()
      }
    }}>
      <div className={styles.sidebarTop}>
        <Link to={home} aria-label={`Viva Derma ${area} dashboard`} className={styles.brand}>
          <span className={styles.brandFull}>Viva Derma</span><span className={styles.brandShort} aria-hidden="true">VD</span>
        </Link>
        <button type="button" className={styles.mobileToggle} aria-controls={navId} aria-expanded={mobileOpen}
          ref={mobileToggle} aria-label={`Toggle ${area} navigation`} onClick={() => setMobileOpen(!mobileOpen)}><Menu size={21} aria-hidden="true" /></button>
      </div>
      <nav id={navId} aria-label={navLabel} className={styles.navigation}>
        {visible.map(({ label, items }) => <div key={label} className={styles.group}>
          <h2>{label}</h2>
          {items.map(({ label: itemLabel, to, icon: Icon }) => {
            const current = to === activeDestination
            return <Link key={to} to={to} aria-current={current ? 'page' : undefined}
              title={collapsed && !patient ? itemLabel : undefined} data-tooltip={patient && collapsed ? itemLabel : undefined}
              onClick={() => setMobileOpen(false)}>
              <Icon size={18} strokeWidth={1.65} aria-hidden="true" /><span>{itemLabel}</span>
            </Link>
          })}
        </div>)}
      </nav>
      {user && <Link to={home + (patient ? '/profile' : '/security')} className={styles.profile} aria-label={`${patient ? 'My profile' : 'Account security'} for ${user.fullName}`}>
        <InitialsAvatar name={user.fullName} />
        <div><strong title={user.fullName}>{user.fullName}</strong><span>{roleLabel}</span></div>
      </Link>}
    </aside>
    <div className={styles.body}>
      <header className={styles.header}>
        <button type="button" className={styles.collapse} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-controls={navId} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <PanelLeftOpen size={19} aria-hidden="true" /> : <PanelLeftClose size={19} aria-hidden="true" />}
        </button>
        <div className={styles.headerActions}>
          {staffOnly || booking
            ? <a href="https://vivadermaclinic.com/" referrerPolicy="no-referrer" className={styles.website}><ArrowUpRight size={16} aria-hidden="true" />View website</a>
            : <Link to="/" className={styles.website}><ArrowUpRight size={16} aria-hidden="true" />View website</Link>}
          {allowed(home + '/notifications') && <NotificationBell />}
          {user && <AdminActionMenu label={roleLabel + ' account'} triggerClassName={styles.accountButton}
            trigger={<><InitialsAvatar name={user.fullName} /><span>{user.fullName}</span><ChevronDown size={16} aria-hidden="true" /></>}
            items={[
              ...(patient ? [{ to: '/account/profile', label: 'My Profile' }] : []),
              { to: home + '/security', label: 'Account Security' },
              { label: signingOut ? 'Signing out…' : 'Sign out', onSelect: () => void signOut(), disabled: signingOut },
            ]} />}
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </header>
      <main className={styles.content}>
        {!staffOnly && !booking && !patient && <BackToDashboard />}
        {allowed(pathname) ? <Outlet context={visible} /> : pathname === '/admin' ? <Navigate replace to={'/admin/' + (destinations.find(page => allowed('/admin/' + page)) ?? 'security')} /> :
          <section role="alert"><h1>Access restricted</h1><p>Your staff role does not include this page.</p><Link to="/admin">Return to your workspace</Link></section>}
      </main>
    </div>
  </div>
}

function BackToDashboard() {
  const { state } = useLocation()
  if (state?.from !== '/admin') return null
  return <Link className={styles.backToDashboard} to="/admin">
    <ArrowLeft size={16} aria-hidden /> Back to Dashboard
  </Link>
}
