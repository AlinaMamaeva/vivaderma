import { useState } from 'react'
import { CheckCircle2, CircleAlert, Mail, ShieldCheck, UserRound, Send, X } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../context/AuthContext'
import { approveLink, cancelInvitation, getPatientInvitations, invitePatient } from '../../services/api/accountSecurity'
import { authErrorMessage } from '../../services/api/auth'
import { AdminFeedback, displayReceived, statusLabel } from './AdminUi'
import actions from './AdminWorkspace.module.scss'
import styles from './PatientInvitations.module.scss'

export function PatientInvitations({ patientId }: { patientId: string }) {
  const { user } = useAuth()
  return user ? <InvitationsForPatient key={user.id + ':' + patientId} id={user.id} patientId={patientId} /> : null
}

function InvitationsForPatient({ id, patientId }: { id: string; patientId: string }) {
  const client = useQueryClient()
  const query = useQuery({ queryKey: ['admin', 'patient', patientId, 'invitations', id], enabled: !!id,
    queryFn: ({ signal }) => getPatientInvitations(id, patientId, signal) })
  const [language, setLanguage] = useState<'en' | 'ru'>('en')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState({ message: '', error: '' })
  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true)
    setFeedback({ message: '', error: '' })
    try {
      await work()
      await client.invalidateQueries({ queryKey: ['admin', 'patient', patientId] })
      await client.invalidateQueries({ queryKey: ['messages'] })
      setFeedback({ message, error: '' })
    } catch (error) { setFeedback({ message: '', error: authErrorMessage(error, 'Could not update the invitation.') }) }
    finally { setBusy(false) }
  }

  const data = query.data
  const active = data?.items.find((item) => !item.linkedAt && (item.state === 'PENDING' || item.state === 'ACCEPTED') && Date.parse(item.expiresAt) > Date.now())

  const invitationNeeded = data && (!data.linked || !data.emailVerified || !data.identityVerified || !!active)

  return <div className={styles.linking}>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {data && <>
      <div className={styles.statusGrid} aria-label="Account verification status">
        {[
          { label: 'Patient account', ready: data.linked, value: data.linked ? 'Account linked' : 'Not linked', icon: UserRound },
          { label: 'Email address', ready: data.emailVerified, value: data.emailVerified ? 'Email verified' : 'Email unverified', icon: Mail },
          { label: 'In-person identity', ready: data.identityVerified, value: data.identityVerified ? 'Identity verified' : 'Verification pending', icon: ShieldCheck },
        ].map(({ label, ready, value, icon: Icon }) => <div className={styles.statusCard} key={label}>
          <span className={styles.statusIcon}><Icon size={19} strokeWidth={1.7} aria-hidden="true" /></span>
          <div><p>{label}</p><strong className={styles.status} data-ready={ready}>
            {ready ? <CheckCircle2 size={16} aria-hidden="true" /> : <CircleAlert size={16} aria-hidden="true" />}{value}
          </strong></div>
        </div>)}
      </div>
      <section className={styles.panel} aria-labelledby="invitation-heading">
        <h3 id="invitation-heading">Account invitation</h3>
        <div className={styles.address}><span>Invitation address</span><strong>{data.email ?? 'Add an email address under Personal Information.'}</strong></div>
        {data.identityVerified ? <p className={styles.muted}>In-person identity verified.</p> : <p className={styles.muted}>Private records require verified email and in-person identity confirmation.</p>}
        {data.provider === 'disabled' && invitationNeeded && <p className={styles.notice}>Account email is unavailable.</p>}
        {invitationNeeded && <div className={styles.actions}>
          <label className={styles.language}>Email language<select value={language} disabled={busy} onChange={(event) => setLanguage(event.target.value === 'ru' ? 'ru' : 'en')}>
            <option value="en">English</option><option value="ru">Русский</option>
          </select></label>
          <button className={`${actions.primary} ${styles.action}`} type="button" disabled={!data.email || data.provider === 'disabled' || busy}
            onClick={() => void run(() => invitePatient(id, patientId, !!active, language), 'Invitation queued.')}>
            <Send size={16} aria-hidden="true" />{active ? 'Resend invitation' : 'Send invitation'}
          </button>
          {active && <button className={`${actions.secondary} ${styles.action}`} type="button" disabled={busy} onClick={() => void run(
            () => cancelInvitation(id, patientId, active.id), 'Invitation revoked.')}> <X size={16} aria-hidden="true" /> Revoke invitation</button>}
        </div>}
        {active?.state === 'ACCEPTED' && <form className={styles.approval} onSubmit={(event) => {
          event.preventDefault()
          const form = event.currentTarget
          const code = String(new FormData(form).get('code'))
          void run(async () => { await approveLink(id, patientId, active.id, code); form.reset() }, 'Patient account securely linked.')
        }}>
          <h4>Confirm account linking</h4>
          <label>In-person linking code<input name="code" required inputMode="numeric" maxLength={8} pattern="[0-9]{8}" /></label>
          <label className={styles.check}><input type="checkbox" required /> I verified this patient’s identity in person.</label>
          <button className={`${actions.primary} ${styles.action}`} type="submit" disabled={busy}><ShieldCheck size={17} aria-hidden="true" /> Approve account linking</button>
        </form>}
      </section>
      <section className={styles.panel} aria-labelledby="invitation-history">
        <h3 id="invitation-history">Invitation history</h3>
        <ul className={styles.history}>{data.items.map((item) => <li key={item.id}>
          <div className={styles.historyHeader}>
            <strong className={styles.historyBadge} data-state={item.linkedAt ? 'LINKED' : item.state}>{item.linkedAt ? 'Linked' : statusLabel(item.state)}</strong>
            {item.delivery && <span className={styles.delivery}>Email queue · {statusLabel(item.delivery.status)}</span>}
          </div>
          <dl className={styles.dates}>
            <div><dt>Created</dt><dd><time dateTime={item.createdAt}>{displayReceived(item.createdAt)}</time></dd></div>
            <div><dt>Expires</dt><dd><time dateTime={item.expiresAt}>{displayReceived(item.expiresAt)}</time></dd></div>
            {item.acceptedAt && <div><dt>Accepted</dt><dd><time dateTime={item.acceptedAt}>{displayReceived(item.acceptedAt)}</time></dd></div>}
            {item.linkedAt && <div><dt>Linked</dt><dd><time dateTime={item.linkedAt}>{displayReceived(item.linkedAt)}</time></dd></div>}
          </dl>
        </li>)}</ul>
        {!data.items.length && <p className={styles.muted}>No invitations have been issued.</p>}
      </section>
    </>}
    {feedback.message && <p role="status">{feedback.message}</p>}
    {feedback.error && <p role="alert">{feedback.error}</p>}
  </div>
}
