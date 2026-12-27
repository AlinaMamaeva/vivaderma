import { useClinicalPreview, useBookingPreview } from '../../context/ReleaseContext'
import { useId, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Eye, EyeOff, KeyRound, Mail, Monitor, ShieldCheck, type LucideIcon } from 'lucide-react'
import type { AuthUser } from '../../types/api'
import { useAuth } from '../../context/AuthContext'
import { accountSecurityKey, changePassword, getAcceptedInvitations, getLinkCode, getSecurity, removeSession, resendVerification } from '../../services/api/accountSecurity'
import { authErrorMessage } from '../../services/api/auth'
import { getOwnMessaging, messagesKey } from '../../services/api/messaging'
import { AdminFeedback, displayReceived } from '../admin/AdminUi'
import baseStyles from './SmsPreferences.module.scss'
import settingsStyles from './AccountSettings.module.scss'

const styles = { ...baseStyles, ...settingsStyles }

import { apiClient } from '../../services/api/client'
import { showCodes } from '../../services/api/staff'

function StaffSecurity() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  return <section className="staff-security"><h2>Two-step verification</h2>
    <p>Your authenticator is connected. Replacing recovery codes invalidates all previous codes and signs out other sessions.</p>
    <button type="button" disabled={busy} onClick={async () => {
      if (busy) return
      setBusy(true)
      setMessage('')
      try {
        const { data } = await apiClient.post('/auth/staff/codes')
        await showCodes(data.recoveryCodes)
        setMessage('New recovery codes saved.')
      } catch { setMessage('Could not confirm replacement. Check your connection and try again.') }
      finally { setBusy(false) }
    }}>{busy ? 'Verifying…' : 'Replace recovery codes'}</button><p role="status">{message}</p></section>
}

export function AccountSecurity() {
  const { user } = useAuth()
  return user ? <SecurityForAccount key={user.id} user={user} /> : null
}

function CardHeading({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return <div className={styles.cardHeading}>
    <span className={styles.icon}><Icon size={22} aria-hidden="true" /></span>
    <div className={styles.headingCopy}><h2>{title}</h2><p>{description}</p></div>
  </div>
}

function PasswordField({ label, name, current = false, invalid = false, describedBy }: {
  label: string; name: string; current?: boolean; invalid?: boolean; describedBy?: string
}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return <div>
    <label htmlFor={id}>{label}</label>
    <div className={styles.passwordInput}>
      <input id={id} name={name} type={visible ? 'text' : 'password'} autoComplete={current ? 'current-password' : 'new-password'}
        required minLength={current ? undefined : 12} maxLength={72} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
      <button className={styles.secondary} type="button" aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        aria-controls={id} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  </div>
}

type Section = 'email' | 'identity' | 'sessions' | 'password'

function SecurityForAccount({ user }: { user: AuthUser }) {
  const booking = useBookingPreview()
  const clinical = useClinicalPreview()
  const linking = !booking || clinical
  const { endSession } = useAuth()
  const id = user.id
  const patient = user.role === 'PATIENT'
  const security = useQuery({ queryKey: [...accountSecurityKey, id], queryFn: ({ signal }) => getSecurity(id, signal) })
  const invitations = useQuery({
    queryKey: [...accountSecurityKey, id, 'invitations'], enabled: patient && linking,
    queryFn: ({ signal }) => getAcceptedInvitations(id, signal),
  })
  const identity = useQuery({
    queryKey: [...messagesKey, id, 'own'], enabled: !booking && patient && !!security.data?.emailVerifiedAt,
    queryFn: ({ signal }) => getOwnMessaging(id, signal),
  })
  const [busy, setBusy] = useState<Section>()
  const [feedback, setFeedback] = useState<{ section: Section; text: string; error?: boolean }>()
  const [linkCode, setLinkCode] = useState<{ code: string; expiresAt: string; invitationId: string }>()
  const [mismatch, setMismatch] = useState(false)
  const passwordHelpId = useId()
  const mismatchId = useId()

  async function run(section: Section, work: () => Promise<void>, message?: string) {
    if (busy) return
    setBusy(section)
    setFeedback(undefined)
    try {
      await work()
      if (message) setFeedback({ section, text: message })
    } catch (error) {
      setFeedback({ section, text: authErrorMessage(error, 'That change could not be completed.'), error: true })
    } finally { setBusy(undefined) }
  }

  function notice(section: Section) {
    if (feedback?.section !== section) return null
    return <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? styles.error : styles.success}>{feedback.text}</p>
  }

  function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const password = String(data.get('password'))
    setFeedback(undefined)
    if (password !== data.get('confirm')) {
      setMismatch(true)
      const confirmation = form.elements.namedItem('confirm')
      if (confirmation instanceof HTMLElement) confirmation.focus()
      return
    }
    if (new TextEncoder().encode(password).length > 72) {
      setFeedback({ section: 'password', text: 'The new password must be 72 bytes or fewer.', error: true })
      return
    }
    setMismatch(false)
    void run('password', async () => { await changePassword(id, String(data.get('current')), password); form.reset(); endSession() })
  }

  return <div className={styles.page}>
    <header className={styles.intro}><h1>Account Security</h1><p>Manage how you verify and protect your account.</p></header>
    {!patient && <StaffSecurity />}
    <div className={styles.cards}>
      <section className={styles.card}>
        <CardHeading icon={Mail} title="Email Verification" description="Confirm that you have access to your account email address." />
        <AdminFeedback loading={security.isPending} error={security.error} retry={() => void security.refetch()} />
        {security.data && <>
          <div className={styles.identity}><strong>{user.email}</strong>
            <span className={styles.badge} data-verified={!!security.data.emailVerifiedAt}>{security.data.emailVerifiedAt ? 'Verified' : 'Not Verified'}</span>
          </div>
          {patient && !security.data.emailVerifiedAt && (security.data.provider === 'disabled' ? <p className={styles.banner}>Account email is currently unavailable.</p>
            : <button className={styles.secondary} type="button" disabled={!!busy} onClick={() => void run('email', () => resendVerification(id),
              'If your account can receive verification email, a link will be sent.')}>{busy === 'email' ? 'Requesting…' : 'Resend Verification Email'}</button>)}
        </>}
        {notice('email')}
      </section>

      {patient && linking && <section className={styles.card}>
        <CardHeading icon={ShieldCheck} title="Patient Identity Verification"
          description="Email verification confirms access to your inbox. The clinic confirms your identity in person before you can access private patient records." />
        {security.data?.identityVerified !== undefined && <span className={styles.badge} data-verified={security.data.identityVerified}>
          {security.data.identityVerified ? 'Identity verified by the clinic' : 'Identity not yet verified'}
        </span>}
        {!booking && security.data?.emailVerifiedAt && identity.data && <span className={styles.badge} data-verified={identity.data.eligible}>
          {identity.data.eligible ? 'Identity verified by the clinic' : 'Identity not yet verified'}
        </span>}
        <AdminFeedback loading={invitations.isPending} error={invitations.error} retry={() => void invitations.refetch()} />
        {invitations.data && (invitations.data.length ? <>
          <p>Show a fresh linking code to the clinic administrator in person after the identity check.</p>
          <ul className={styles.rows}>{invitations.data.map((invite) => <li className={styles.row} key={invite.id}>
            <div className={styles.rowDetails}><strong>Accepted invitation</strong>
              <small>Awaiting in-person verification · Expires <time dateTime={invite.expiresAt}>{displayReceived(invite.expiresAt)}</time></small>
              {linkCode?.invitationId === invite.id && <p role="status">Linking code <strong>{linkCode.code}</strong> · Expires {displayReceived(linkCode.expiresAt)}</p>}
            </div>
            <button className={styles.secondary} type="button" disabled={!!busy} onClick={() => void run('identity', async () => {
              setLinkCode(undefined)
              setLinkCode({ ...(await getLinkCode(id, invite.id)), invitationId: invite.id })
            })}>{busy === 'identity' ? 'Generating…' : 'Generate linking code'}</button>
          </li>)}</ul>
        </> : <p>No invitations awaiting in-person verification.</p>)}
        {notice('identity')}
      </section>}

      <section className={styles.card}>
        <CardHeading icon={Monitor} title="Active Sessions" description="Review your sign-ins and revoke any session you no longer use." />
        <AdminFeedback loading={security.isPending} error={security.error} retry={() => void security.refetch()} />
        {security.data && <>
          {security.data.sessions.length ? <ul className={styles.rows}>{security.data.sessions.map((session) => <li className={styles.row} key={session.id}>
            <div className={styles.rowDetails}>
              <div><strong>{session.current ? 'Current session' : 'Another session'}</strong>
                {session.current && <span className={styles.badge} data-verified="true">This session</span>}</div>
              <small>Signed in <time dateTime={session.createdAt}>{displayReceived(session.createdAt)}</time></small>
              <small>Expires <time dateTime={session.expiresAt}>{displayReceived(session.expiresAt)}</time></small>
            </div>
            <button className={styles.secondary} type="button" disabled={!!busy} onClick={() => void run('sessions', async () => {
              await removeSession(id, session.id)
              if (session.current) endSession()
              else await security.refetch()
            }, 'Session revoked.')}>Revoke session</button>
          </li>)}</ul> : <p>No active sessions to display.</p>}
          <button className={styles.secondary + ' ' + styles.destructive} type="button" disabled={!!busy} onClick={() => {
            if (window.confirm('Sign out from all devices, including this one?')) void run('sessions', async () => { await removeSession(id); endSession() })
          }}>Sign Out From All Devices</button>
        </>}
        {notice('sessions')}
      </section>

      <section className={styles.card}>
        <CardHeading icon={KeyRound} title="Change Password" description="Changing your password signs you out on all devices." />
        <form className={styles.form} onSubmit={submitPassword} onChange={() => {
          setMismatch(false)
          if (feedback?.section === 'password') setFeedback(undefined)
        }}>
          <fieldset disabled={!!busy}>
            <PasswordField label="Current password" name="current" current />
            <PasswordField label="New password" name="password" describedBy={passwordHelpId} />
            <small id={passwordHelpId}>Use at least 12 characters and no more than 72 bytes.</small>
            <PasswordField label="Confirm new password" name="confirm" invalid={mismatch} describedBy={mismatch ? mismatchId : undefined} />
            {mismatch && <p className={styles.error} id={mismatchId} role="alert">The passwords must match.</p>}
          </fieldset>
          <button className={styles.primary} type="submit" disabled={!!busy}>{busy === 'password' ? 'Updating…' : 'Update Password'}</button>
          {notice('password')}
        </form>
      </section>
    </div>
  </div>
}
