import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router'
import { dashboardPath, useAuth } from '../context/AuthContext'
import { authErrorMessage } from '../services/api/auth'
import styles from './AuthPages.module.scss'

export function AuthPage({ mode, stay, onMode }: { mode: 'login' | 'register'; stay?: boolean; onMode?: () => void }) {
  const { user, login, register } = useAuth()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const registering = mode === 'register'

  if (user && stay) return null
  if (user) return <Navigate to={dashboardPath(user.role)} replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return

    const data = new FormData(event.currentTarget)
    const password = String(data.get('password') ?? '')
    if (new TextEncoder().encode(password).length > 72) {
      setError('Use a password of at most 72 UTF-8 bytes.')
      return
    }

    pending.current = true
    setSending(true)
    setError('')
    const credentials = { email: String(data.get('email') ?? ''), password }
    try {
      if (registering) {
        await register({ ...credentials, fullName: String(data.get('name') ?? '') })
      } else {
        await login(credentials)
      }
    } catch (error) {
      setError(authErrorMessage(error, 'We could not complete your request. Please try again.'))
    } finally {
      pending.current = false
      setSending(false)
    }
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="auth-heading">
        <h1 id="auth-heading">{registering ? 'Create an account' : 'Sign in'}</h1>
        {location.search === '?expired=1' && <p role="status">Your session expired. Sign in again to continue.</p>}
        <form onSubmit={submit} aria-busy={sending} className={styles.form}>
          <fieldset disabled={sending}>
            {registering && (
              <label>
                Full name
                <input name="name" autoComplete="name" maxLength={120} required />
              </label>
            )}
            <label>
              Email address
              <input name="email" type="email" autoComplete="username" maxLength={254} required />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete={registering ? 'new-password' : 'current-password'}
                minLength={registering ? 12 : undefined}
                maxLength={72}
                aria-describedby={registering ? 'password-guidance' : undefined}
                required
              />
            </label>
            {registering && <p id="password-guidance" className={styles.hint}>Use at least 12 characters.</p>}
            <button className={styles.button} type="submit">
              {sending ? (registering ? 'Creating account…' : 'Signing in…') : (registering ? 'Create account' : 'Sign in')}
            </button>
          </fieldset>
          {error && <p className={styles.error} role="alert">{error}</p>}
        </form>
        <p className={styles.switch}>
          {registering ? 'Already have an account? ' : 'New to Viva Derma? '}
          {onMode ? <button type="button" onClick={onMode}>{registering ? 'Sign in' : 'Create an account'}</button>
            : <Link to={registering ? '/login' : '/register'}>{registering ? 'Sign in' : 'Create an account'}</Link>}
        </p>
        {!registering && !stay && <p className={styles.recoveryFooter}><Link className={styles.textLink} to="/forgot-password">Forgot your password?</Link></p>}
      </section>
    </main>
  )
}
