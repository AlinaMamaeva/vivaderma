import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { getAdminOverview } from '../../services/api/admin'
import { AdminFeedback, displayReceived, displayTime, StatusBadge } from './AdminUi'
import styles from './AdminPages.module.scss'

const metrics = [
  { key: 'todayAppointments', label: 'Today’s appointments' },
  { key: 'pendingAppointments', label: 'Pending appointment requests' },
  { key: 'registeredPatients', label: 'Registered patients' },
  { key: 'unreadMessages', label: 'Unread contact messages' },
  { key: 'pendingCallbacks', label: 'Pending callback requests' },
] as const

export function AdminOverview() {
  const query = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: ({ signal }) => getAdminOverview(signal) })
  const overview = query.data

  return (
    <>
      <h1 className={styles.heading}>Admin Dashboard</h1>
      <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {overview && (
        <>
          <dl className={styles.metrics}>
            {metrics.map(({ key, label }) => (
              <div className={styles.card} key={key}><dt>{label}</dt><dd>{overview.stats[key]}</dd></div>
            ))}
          </dl>
          <div className={styles.overview}>
            <section className={styles.card}>
              <h2>Today’s schedule</h2>
              <p className={styles.muted}>{overview.timeZone}</p>
              {overview.schedule.length === 0 ? <p>No appointments scheduled today.</p> : (
                <ul className={styles.list}>
                  {overview.schedule.map((entry) => (
                    <li key={entry.id}>
                      <strong>{displayTime(entry.startsAt, overview.timeZone)} · {entry.clientName}</strong>
                      <span>{entry.treatment.name}</span>
                      <StatusBadge status={entry.status} />
                    </li>
                  ))}
                </ul>
              )}
              <Link to="/admin/appointments">View appointments</Link>
            </section>
            <section className={styles.card}>
              <h2>Recent messages</h2>
              {overview.messages.length === 0 ? <p>No contact messages yet.</p> : (
                <ul className={styles.list}>
                  {overview.messages.map((entry) => (
                    <li key={entry.id}>
                      <Link to={`/admin/messages?message=${entry.id}`}>{entry.subject}</Link>
                      <span>{entry.fullName} · {displayReceived(entry.createdAt)}</span>
                      <StatusBadge status={entry.isRead ? 'READ' : 'UNREAD'} />
                    </li>
                  ))}
                </ul>
              )}
              <Link to="/admin/messages">View messages</Link>
            </section>
          </div>
        </>
      )}
    </>
  )
}
