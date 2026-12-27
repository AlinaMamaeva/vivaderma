import { useStaffPortal } from '../context/ReleaseContext'
import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router'
import { dashboardPath, useAuth } from '../context/AuthContext'
import { authErrorMessage, requestRegistration } from '../services/api/auth'
import styles from './AuthPages.module.scss'

export function AuthPage({ mode, stay, onMode }: { mode: 'login' | 'register'; stay?: boolean; onMode?: () => void }) {
  const staffOnly = useStaffPortal()
  const { user, login } = useAuth()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [requestedEmail, setRequestedEmail] = useState('')
  const pending = useRef(false)
  const registering = mode === 'register'

  if (user && stay) return null
  if (user) return <Navigate to={dashboardPath(user.role)} replace />

  async function sendRegistration(email: string) {
    if (pending.current) return
    pending.current = true
    setSending(true)
    setError('')
    try {
      await requestRegistration(email)
      setRequestedEmail(email.trim())
    } catch (error) {
      setError(authErrorMessage(error, 'Could not request account instructions. Please try again.'))
    } finally {
      pending.current = false
      setSending(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const data = new FormData(event.currentTarget)
    const email = String(data.get('email') ?? '')
    if (registering) {
      await sendRegistration(email)
      return
    }

    const password = String(data.get('password') ?? '')
    if (new TextEncoder().encode(password).length > 72) {
      setError('Use a password of at most 72 UTF-8 bytes.')
      return
    }
    pending.current = true
    setSending(true)
    setError('')
    try {
      await login({ email, password })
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
        <h1 id="auth-heading">{registering ? requestedEmail ? 'Check your email' : 'Create an account' : 'Sign in'}</h1>
        {location.search === '?expired=1' && <p role="status">Your session expired. Sign in again to continue.</p>}
        {registering && requestedEmail ? <>
          <p className={styles.hint} role="status">If this address can receive account email, we will send instructions to continue. Check your inbox and spam folder.</p>
          <button className={styles.button} type="button" disabled={sending} onClick={() => void sendRegistration(requestedEmail)}>
            {sending ? 'Requesting…' : 'Request another email'}
          </button>
          <p className={styles.switch}><button type="button" disabled={sending} onClick={() => { setRequestedEmail(''); setError('') }}>Use a different email</button></p>
        </> : <form onSubmit={submit} aria-busy={sending} className={styles.form}>
          <fieldset disabled={sending}>
            <label>
              Email address
              <input name="email" type="email" autoComplete="username" maxLength={254} required />
            </label>
            {!registering && <label>
              Password
              <input name="password" type="password" autoComplete="current-password" maxLength={72} required />
            </label>}
            {registering && <p className={styles.hint}>We'll send instructions to verify your email and complete your account.</p>}
            <button className={styles.button} type="submit">
              {sending ? (registering ? 'Requesting…' : 'Signing in…') : (registering ? 'Continue' : 'Sign in')}
            </button>
          </fieldset>
        </form>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {!staffOnly && <><p className={styles.switch}>
          {registering ? 'Already have an account? ' : 'New to Viva Derma? '}
          {onMode ? <button type="button" onClick={onMode}>{registering ? 'Sign in' : 'Create an account'}</button>
            : <Link to={registering ? '/login' : '/register'}>{registering ? 'Sign in' : 'Create an account'}</Link>}
        </p>
        {!registering && !stay && <p className={styles.recoveryFooter}><Link className={styles.textLink} to="/forgot-password">Forgot your password?</Link></p>}</>}
      </section>
    </main>
  )
}
