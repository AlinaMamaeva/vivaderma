import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { isAxiosError } from 'axios'
import { Check, Mail } from 'lucide-react'
import type { ApiErrorResponse } from '../types/api'
import { Link } from 'react-router'
import { dashboardPath, useAuth } from '../context/AuthContext'
import { acceptPatientInvitation, forgotPassword, resendVerification, resetPassword, verifyEmail } from '../services/api/accountSecurity'
import { authErrorMessage } from '../services/api/auth'
import { AuthPage } from './AuthPage'
import styles from './AuthPages.module.scss'

function Card({ title, children, recovery = false }: { title: string; children: ReactNode; recovery?: boolean }) {
  return <main className={styles.page}><section className={recovery ? `${styles.card} ${styles.recovery}` : styles.card} aria-labelledby="security-link-title">
    <h1 id="security-link-title">{title}</h1>{children}
  </section></main>
}

function useAccountToken() {
  const [token, setToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token'))
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }, [])
  return { token, clear: () => setToken(null) }
}

export function ForgotPasswordPage() {
  const [state, setState] = useState({ pending: false, success: false, error: '' })
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state.pending) return
    const email = String(new FormData(event.currentTarget).get('email'))
    setState({ pending: true, success: false, error: '' })
    try {
      await forgotPassword(email)
      setState({ pending: false, success: true, error: '' })
    } catch (error) {
      setState({ pending: false, success: false, error: authErrorMessage(error, 'Could not request a reset link. Please try again.') })
    }
  }
  return <Card title="Forgot password" recovery>
    <span className={styles.recoveryIcon}><Mail size={22} aria-hidden="true" /></span>
    {state.success
      ? <p className={styles.recoveryNotice} role="status">If this address can receive account email, a password reset link will be sent.</p>
      : <>
        <p className={styles.recoveryDescription}>Enter your email address to request a secure password reset link.</p>
        <form className={styles.form} onSubmit={submit} aria-busy={state.pending}>
          <fieldset disabled={state.pending}>
            <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
            <button type="submit" className={styles.button}>{state.pending ? 'Requesting…' : 'Request reset link'}</button>
          </fieldset>
        </form>
      </>}
    {state.error && <p className={styles.error} role="alert">{state.error}</p>}
    <p className={styles.recoveryFooter}><Link className={styles.textLink} to="/login">Back to sign in</Link></p>
  </Card>
}

export function ResetPasswordPage() {
  const { token, clear } = useAccountToken()
  const { endSession } = useAuth()
  const [state, setState] = useState({ pending: false, success: false, error: '' })
  const validFormat = token !== null && /^[a-zA-Z0-9_-]{43}$/.test(token)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || !validFormat || state.pending) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get('password'))
    if (password !== data.get('confirm')) {
      setState({ pending: false, success: false, error: 'The passwords must match.' })
      return
    }
    if (new TextEncoder().encode(password).length > 72) {
      setState({ pending: false, success: false, error: 'Use a password of at most 72 UTF-8 bytes.' })
      return
    }
    setState({ pending: true, success: false, error: '' })
    try {
      await resetPassword(token, password)
      clear()
      endSession()
      setState({ pending: false, success: true, error: '' })
    } catch (error) {
      const invalidLink = isAxiosError<ApiErrorResponse>(error) && error.response?.data?.error?.code === 'ACCOUNT_LINK_INVALID'
      if (invalidLink) clear()
      setState({ pending: false, success: false, error: invalidLink
        ? 'This password reset link has expired, was already used, or is invalid. Request a new link to continue.'
        : authErrorMessage(error, 'Password could not be reset. Please try again.') })
    }
  }
  return <Card title={state.success ? 'Password updated' : 'Reset password'} recovery>
    {state.success ? <>
      <span className={`${styles.recoveryIcon} ${styles.checkIcon}`}><Check size={22} aria-hidden="true" /></span>
      <p className={styles.recoveryNotice} role="status">Your password was changed. Sign in with your new password.</p>
      <Link className={styles.button} to="/login">Sign In</Link>
    </> : <>
      {validFormat && <>
        <p className={styles.recoveryDescription}>Choose a new password for your Viva Derma account.</p>
        <form className={styles.form} onSubmit={submit} aria-busy={state.pending}>
          <fieldset disabled={state.pending}>
            <label>New password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={72}
              aria-describedby="reset-password-guidance" /></label>
            <p className={styles.hint} id="reset-password-guidance">Use at least 12 characters.</p>
            <label>Confirm new password<input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={72} /></label>
            <button className={styles.button} type="submit">{state.pending ? 'Resetting…' : 'Reset password'}</button>
          </fieldset>
        </form>
      </>}
      {(state.error || !validFormat) && <p className={styles.error} role="alert">{state.error || 'This password reset link is missing or invalid.'}</p>}
      <p className={styles.recoveryFooter}><Link className={styles.textLink} to="/forgot-password">Request a new link</Link></p>
    </>}
  </Card>
}

export function IdentityLinkPage({ invitation }: { invitation?: boolean }) {
  const { token, clear } = useAccountToken()
  const { user, loading, refresh } = useAuth()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [state, setState] = useState({ pending: false, success: '', error: '' })
  const title = invitation ? 'Accept invitation' : 'Verify email'
  if (loading) return <Card title={title}><p role="status">Loading…</p></Card>
  if (token && !user) return <>
    <Card title={title}><p>Sign in with the email address that received this link.</p></Card>
    <AuthPage key={mode} stay mode={mode} onMode={() => setMode(mode === 'login' ? 'register' : 'login')} />
  </>
  async function action(resend: boolean) {
    if (!user || (!resend && !token)) return
    setState({ pending: true, success: '', error: '' })
    try {
      if (resend) await resendVerification(user.id)
      else if (invitation) await acceptPatientInvitation(user.id, token!)
      else await verifyEmail(user.id, token!)
      if (!resend) { clear(); refresh() }
      setState({ pending: false, error: '', success: resend ? 'If your account can receive verification email, a link will be sent.'
        : invitation ? 'Invitation accepted. Continue to Account Security for the in-person verification step.' : 'Your email is verified.' })
    } catch (error) { setState({ pending: false, success: '', error: authErrorMessage(error, 'This link could not be processed.') }) }
  }

  return <Card title={title}>
    {state.success && <p role="status">{state.success}</p>}
    {state.error && <p role="alert">{state.error}</p>}
    {user && token && <>
      <p>Signed in as {user.email}.</p>
      {invitation && !user.emailVerifiedAt
        ? <><p>Verify this account’s email first, then return to the invitation link from your email.</p>
          <button className={styles.button} type="button" disabled={state.pending} onClick={() => void action(true)}>Request verification email</button></>
        : <button className={styles.button} type="button" disabled={state.pending} onClick={() => void action(false)}>
          {state.pending ? 'Checking…' : title}
        </button>}
    </>}
    {!token && !state.success && <p role="alert">This link is missing or invalid. Request a new link from Account Security or contact the clinic about an invitation.</p>}
    <p><Link to={user ? dashboardPath(user.role) + '/security' : '/login'}>{user ? 'Account Security' : 'Sign in'}</Link></p>
  </Card>
}
