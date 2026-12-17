import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CalendarPlus, ChevronDown, Clock3, UserRound } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { PatientProfileForm } from '../../components/PatientProfileForm'
import { useAuth } from '../../context/AuthContext'
import { getPatientAppointments, getPatientProfile, updatePatientProfile } from '../../services/api/patients'
import type { AppointmentPeriod, PatientAppointment } from '../../types/patients'
import { AdminFeedback, displayTime, Pagination, rowsPerPage, StatusBadge } from '../admin/AdminUi'
import { InitialsAvatar } from '../admin/AdminWorkspace'
import { authErrorMessage } from '../../services/api/auth'
import history from '../../components/VisitHistory.module.scss'
import filtersStyle from '../Notifications.module.scss'
import buttons from './PatientOverview.module.scss'
import styles from './MyAppointments.module.scss'
import baseSettings from './SmsPreferences.module.scss'
import accountSettings from './AccountSettings.module.scss'

const settings = { ...baseSettings, ...accountSettings }

export function MyProfile() {
  const { user } = useAuth()
  const client = useQueryClient()
  const key = ['account', user?.id, 'profile']
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => getPatientProfile(signal) })

  const name = query.data?.fullName ?? user?.fullName
  return (
    <div className={settings.page}>
      <header className={settings.profileHeader}>
        {name && <InitialsAvatar name={name} className={settings.avatar} />}
        <div className={settings.intro}><h1>My Profile</h1>{name && <p>{name}</p>}</div>
      </header>
      <section className={settings.card}>
        <div className={settings.cardHeading}>
          <span className={settings.icon}><UserRound size={22} aria-hidden="true" /></span>
          <div className={settings.headingCopy}><h2>Personal Information</h2><p>Manage the name and phone number on your patient profile.</p></div>
        </div>
        {user && <p className={settings.identity}>Account email <span className={settings.badge} data-verified={!!user.emailVerifiedAt}>
          {user.emailVerifiedAt ? 'Verified' : 'Not Verified'}
        </span></p>}
        <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
        {query.data && (
          <PatientProfileForm key={query.data.id} profile={query.data} editableEmail={false}
            appearance={{ form: settings.form, submit: settings.primary, success: settings.success }} onSave={async (input) => {
            const profile = await updatePatientProfile(input)
            client.setQueryData(key, profile)
            void client.invalidateQueries({ queryKey: ['auth', 'me'] })
          }} />
        )}
      </section>
    </div>
  )
}

const appointmentPeriods = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Past Visits' },
] as const

function BookAppointment() {
  return <Link className={buttons.primary} to="/book-appointment">
    <CalendarPlus size={18} aria-hidden="true" /> Book Appointment
  </Link>
}

function AppointmentCard({ item, timeZone, direct }: { item: PatientAppointment; timeZone: string; direct: boolean }) {
  const date = new Date(item.startsAt)
  const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone }).format(date)
  const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone }).format(date)
  const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', timeZone }).format(date)
  const duration = item.treatmentDuration ?? Math.round((Date.parse(item.endsAt) - date.getTime()) / 60_000)

  return <li>
    <article className={styles.card}>
      <div className={styles.summary}>
        <time className={styles.dateBlock} dateTime={item.startsAt} aria-label={fullDate}>
          <span aria-hidden="true">{month}</span><strong aria-hidden="true">{day}</strong>
        </time>
        <div className={styles.copy}>
          <h2>{item.treatment.name}</h2>
          <p className={styles.schedule}>
            <Clock3 size={16} aria-hidden="true" />
            <time dateTime={item.startsAt}>{displayTime(item.startsAt, timeZone)}</time>
            <span className={styles.duration}>{duration} min</span>
          </p>
        </div>
        <div className={styles.status}><StatusBadge status={item.status} /></div>
      </div>
      <details className={styles.details} open={direct || undefined}>
        <summary>Appointment details <ChevronDown size={17} aria-hidden="true" /></summary>
        <dl>
          <div><dt>Date</dt><dd>{fullDate}</dd></div>
          <div><dt>Time</dt><dd>
            <time dateTime={item.startsAt}>{displayTime(item.startsAt, timeZone)}</time>
            {' – '}
            <time dateTime={item.endsAt}>{displayTime(item.endsAt, timeZone)}</time>
          </dd></div>
          <div><dt>Clinic time zone</dt><dd>{timeZone}</dd></div>
        </dl>
      </details>
    </article>
  </li>
}

export function MyAppointments() {
  const { user } = useAuth()
  const [page, setPage] = useState(1)
  const [period, setPeriod] = useState<AppointmentPeriod>('upcoming')
  const [parameters, setParameters] = useSearchParams()
  const record = parameters.get('record') ?? undefined
  const filters = { page: record ? 1 : page, limit: rowsPerPage, period, record }
  const query = useQuery({
    queryKey: ['account', user?.id, 'appointments', filters],
    queryFn: ({ signal }) => getPatientAppointments(filters, signal),
  })

  function selectPeriod(next: AppointmentPeriod) {
    setPeriod(next)
    setPage(1)
    if (record) setParameters({})
  }

  const data = query.data
  return (
    <section className={`${history.stack} ${history.patientPage}`}>
      <header className={history.header}>
        <div><h1>My Appointments</h1><p>See what’s coming up and revisit your appointment history with Viva Derma.</p></div>
        <BookAppointment />
      </header>

      <div className={styles.toolbar}>
        {record
          ? <button className={buttons.secondary} type="button" onClick={() => selectPeriod(period)}>View all appointments</button>
          : <div className={filtersStyle.filters} role="group" aria-label="Appointment period">
            {appointmentPeriods.map(({ value, label }) => <button key={value} type="button" aria-pressed={period === value}
              onClick={() => { if (period !== value) selectPeriod(value) }}>{label}</button>)}
          </div>}
        {!!data?.items.length && <p>Clinic time · {data.timeZone}</p>}
      </div>

      {query.isPending && <div className={styles.feedback} role="status">Loading appointments…</div>}
      {query.isError && <div className={styles.feedback} role="alert">
        <p>{authErrorMessage(query.error, 'Could not load appointments.')}</p>
        <button className={buttons.secondary} type="button" onClick={() => void query.refetch()}>Try again</button>
      </div>}
      {data?.items.length ? <ul className={styles.list} aria-label="Appointments">
        {data.items.map((item) => <AppointmentCard key={item.id} item={item} timeZone={data.timeZone} direct={Boolean(record)} />)}
      </ul> : data && <div className={`${history.empty} ${styles.empty}`}>
        <span className={buttons.icon}><CalendarDays size={22} aria-hidden="true" /></span>
        <h2>{record ? 'Appointment unavailable' : period === 'upcoming' ? 'No upcoming appointments' : 'No past visits'}</h2>
        <p>{record ? 'This appointment is unavailable in your account.' : period === 'upcoming'
          ? 'Book your next visit when you’re ready.' : 'Past and closed appointments will appear here.'}</p>
        <BookAppointment />
      </div>}
      {!record && data && data.total > rowsPerPage && <div className={styles.pagination}>
        <Pagination page={page} total={data.total} onPage={setPage} />
      </div>}
    </section>
  )
}
