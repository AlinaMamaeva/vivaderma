import { Navigate, Outlet } from 'react-router'
import { dashboardPath, useAuth } from '../context/AuthContext'
import type { UserRole } from '../types/api'
import styles from '../pages/AuthPages.module.scss'

export function ProtectedRoute({ role }: { role: UserRole }) {
  const { user, loading, failed, refresh } = useAuth()

  if (loading) return <main className={styles.page}><p role="status">Checking your session…</p></main>
  if (failed) {
    return (
      <main className={styles.page}>
        <p role="alert">We could not check your session.</p>
        <button className={styles.button} type="button" onClick={refresh}>Try again</button>
      </main>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== role) return <Navigate to={dashboardPath(user.role)} replace />
  // Do not carry a dialog, comparison or form across a verified viewer change.
  return <Outlet key={JSON.stringify([user.id, user.role, user.staffRole, user.emailVerifiedAt])} />
}
