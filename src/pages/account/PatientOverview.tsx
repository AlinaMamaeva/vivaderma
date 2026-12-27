import { useQuery } from '@tanstack/react-query'
import {
  UserRound, ShieldCheck, ArrowRight, CalendarCheck, CalendarDays, ClipboardList, Image, Mail, Package, Sparkles,
} from 'lucide-react'
import { Link } from 'react-router'
import { rate } from '../../components/RoutineProgress'
import { useMessagingPreview, usePhotoPreview, useClinicalPreview, useBookingPreview } from '../../context/ReleaseContext'
import { useAuth } from '../../context/AuthContext'
import { getConversation, getOwnMessaging, messagesKey } from '../../services/api/messaging'
import { getPatientAppointments } from '../../services/api/patients'
import { getPatientRoutine } from '../../services/api/routine'
import type { PatientAppointment } from '../../types/patients'
import { AdminFeedback, displayTime, StatusBadge } from '../admin/AdminUi'
import styles from './PatientOverview.module.scss'

const bookingShortcuts = [
  { label: 'My Profile', path: 'profile', icon: UserRound, description: 'Review your contact information.' },
  { label: 'Account Security', path: 'security', icon: ShieldCheck, description: 'Manage your password and sessions.' },
]

const shortcuts = [
  { label: 'My Skincare Routine', path: 'skincare-routine', icon: Sparkles, description: 'See your personalized skincare plan.' },
  { label: 'Daily Skincare Tracker', path: 'daily-routine', icon: CalendarCheck, description: 'Keep track of your daily routine.' },
  { label: 'My Skin Journey', path: 'photos', icon: Image, description: 'Revisit your private progress photos.' },
  { label: 'Messages', path: 'messages', icon: Mail, description: 'Connect with your care team.' },
  { label: 'Treatment History', path: 'treatment-history', icon: ClipboardList, description: 'Review your past treatments and visits.' },
  { label: 'My Orders', path: 'orders', icon: Package, description: 'See your orders and their status.' },
]

function NextAppointment({ appointment, timeZone }: { appointment: PatientAppointment; timeZone: string }) {
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone }).format(new Date(appointment.startsAt))
  return <div className={styles.appointmentDetails}>
    <div className={styles.treatment}>
      <h3>{appointment.treatment.name}</h3>
      {appointment.status === 'PENDING' ? <span className={styles.pending}>Pending confirmation</span>
        : <StatusBadge status={appointment.status} />}
    </div>
    <p><time dateTime={appointment.startsAt}>{date}</time></p>
    <p><time dateTime={appointment.startsAt}>{displayTime(appointment.startsAt, timeZone)}</time>
      {' – '}<time dateTime={appointment.endsAt}>{displayTime(appointment.endsAt, timeZone)}</time>
      <span className={styles.clinicTime}> · Clinic time ({timeZone})</span>
    </p>
  </div>
}

const clinicalShortcuts = [...shortcuts.filter(item =>
  ['skincare-routine', 'daily-routine', 'treatment-history'].includes(item.path)), ...bookingShortcuts]

const photoShortcuts = [...clinicalShortcuts, ...shortcuts.filter(item => item.path === 'photos')]

const communicationShortcuts = [...photoShortcuts, ...shortcuts.filter(item => item.path === 'messages')]

export function PatientOverview() {
  const booking = useBookingPreview()
  const clinical = useClinicalPreview()
  const communications = useMessagingPreview()
  const photos = usePhotoPreview()
  const { user } = useAuth()
  const upcoming = useQuery({
    queryKey: ['account', user?.id, 'next-appointment'],
    queryFn: ({ signal }) => getPatientAppointments({ page: 1, limit: 1, period: 'upcoming' }, signal),
  })
  const routine = useQuery({
    enabled: !booking,
    queryKey: ['account', user?.id, 'routine', undefined],
    queryFn: ({ signal }) => getPatientRoutine(undefined, signal),
    refetchOnMount: 'always',
  })
  const messaging = useQuery({
    queryKey: [...messagesKey, user?.id, 'own'],
    queryFn: ({ signal }) => getOwnMessaging(user!.id, signal),
    enabled: (!booking || communications) && !!user, refetchInterval: 15_000, retry: false,
  })
  const conversationId = messaging.data?.conversationId
  const unread = useQuery({
    queryKey: [...messagesKey, user?.id, 'overview-unread', conversationId],
    queryFn: async ({ signal }) => (await getConversation(user!, conversationId!, null, signal)).unread,
    enabled: (!booking || communications) && !!user && !!conversationId, refetchInterval: 12_000, retry: false,
  })
  const firstName = user?.fullName.trim().split(/\s+/)[0]
  const appointment = upcoming.data?.items[0]
  const counts = routine.data?.day.plan ? routine.data.day.counts.all : undefined
  const progress = counts ? rate(counts) : '—'

  return <div className={styles.overview}>
    <section className={styles.welcome} aria-labelledby="patient-welcome">
      <div>
        <h1 id="patient-welcome">{firstName ? `Welcome, ${firstName}` : 'Welcome'}</h1>
        <p>Your journey to healthy, beautiful skin starts here.</p>
      </div>
      <Link to="/book-appointment" className={styles.primary}><CalendarDays size={19} aria-hidden="true" />Book an Appointment</Link>
    </section>

    <section className={styles.appointment} aria-labelledby="next-appointment">
      <div className={styles.appointmentTop}>
        <span className={styles.icon}><CalendarDays size={22} aria-hidden="true" /></span>
        <h2 id="next-appointment">Next appointment</h2>
      </div>
      <AdminFeedback loading={upcoming.isPending} error={upcoming.error} retry={() => void upcoming.refetch()} />
      {upcoming.data && (appointment ? <NextAppointment appointment={appointment} timeZone={upcoming.data.timeZone} />
        : <div className={styles.appointmentDetails}>
          <h3>You have no upcoming appointments.</h3>
          <p>Ready for your next visit? <Link to="/book-appointment">Find a time that works for you.</Link></p>
        </div>)}
      <Link to="/account/appointments" className={styles.secondary}>View My Appointments <ArrowRight size={17} aria-hidden="true" /></Link>
    </section>

    <section aria-labelledby="quick-access">
      <h2 id="quick-access">Quick access</h2>
      <ul className={styles.shortcuts}>
        {(communications ? communicationShortcuts : photos ? photoShortcuts : clinical ? clinicalShortcuts : booking ? bookingShortcuts : shortcuts).map(({ label, path, icon: Icon, description }) => <li key={path}>
          <Link to={`/account/${path}`}>
            <span className={styles.icon}><Icon size={21} strokeWidth={1.65} aria-hidden="true" /></span>
            <ArrowRight className={styles.arrow} size={18} aria-hidden="true" />
            <strong>{label}</strong>
            <span className={styles.description}>{description}</span>
            {path === 'daily-routine' && progress !== '—' && <span className={styles.detail}>{progress} complete today</span>}
            {path === 'messages' && unread.data !== undefined && <span className={styles.detail}>{unread.data} unread</span>}
          </Link>
        </li>)}
      </ul>
    </section>
  </div>
}
