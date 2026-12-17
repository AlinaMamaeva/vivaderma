import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { authErrorMessage } from '../services/api/auth'
import styles from './AuthPages.module.scss'

export function DashboardPage() {
  const { user, logout } = useAuth()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  async function handleLogout() {
    if (sending) return
    setSending(true)
    setError('')
    try {
      await logout()
    } catch (error) {
      setError(authErrorMessage(error, 'We could not sign you out. Please try again.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="dashboard-heading">
        <h1 id="dashboard-heading">{user?.role === 'ADMIN' ? 'Admin Dashboard' : 'Patient Dashboard'}</h1>
        <p>Signed in as {user?.fullName}.</p>
        <button className={styles.button} type="button" onClick={handleLogout} disabled={sending}>
          {sending ? 'Signing out…' : 'Sign out'}
        </button>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
    </main>
  )
}
