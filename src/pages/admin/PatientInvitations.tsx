import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../context/AuthContext'
import { approveLink, cancelInvitation, getPatientInvitations, invitePatient } from '../../services/api/accountSecurity'
import { authErrorMessage } from '../../services/api/auth'
import { AdminFeedback, displayReceived, statusLabel } from './AdminUi'
import styles from './AdminPages.module.scss'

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

  return <>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {data && <>
      <p>{data.linked ? 'Account linked' : 'Clinic profile without a linked account'} · {data.emailVerified ? 'Email verified' : 'Email unverified'}</p>
      <p>{data.identityVerified ? 'In-person identity verified.' : 'Private records require verified email and in-person identity confirmation.'}</p>
      <p>Invitation address {data.email ?? 'Add an email address under Personal Information.'}</p>
      {data.provider === 'disabled' && <p>Account email is unavailable.</p>}
      <div className={styles.actions}>
        <label>Email language <select value={language} onChange={(event) => setLanguage(event.target.value === 'ru' ? 'ru' : 'en')}>
          <option value="en">English</option><option value="ru">Русский</option>
        </select></label>
        <button type="button" disabled={!data.email || data.provider === 'disabled' || busy}
          onClick={() => void run(() => invitePatient(id, patientId, !!active, language), 'Invitation queued.')}>
          {active ? 'Resend invitation' : 'Send invitation'}
        </button>
        {active && <button type="button" disabled={busy} onClick={() => void run(
          () => cancelInvitation(id, patientId, active.id), 'Invitation revoked.')}>Revoke invitation</button>}
      </div>
      {active?.state === 'ACCEPTED' && <form className={styles.actions} onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget
        const code = String(new FormData(form).get('code'))
        void run(async () => { await approveLink(id, patientId, active.id, code); form.reset() }, 'Patient account securely linked.')
      }}>
        <label>In-person linking code <input name="code" required inputMode="numeric" maxLength={8} pattern="[0-9]{8}" /></label>
        <label><input type="checkbox" required /> I verified this patient’s identity in person.</label>
        <button type="submit" disabled={busy}>Approve account linking</button>
      </form>}
      <ul className={styles.list}>{data.items.map((item) => <li key={item.id}>
        <strong>{item.linkedAt ? 'Linked' : statusLabel(item.state)}</strong>
        <span>Created {displayReceived(item.createdAt)} · Expires {displayReceived(item.expiresAt)}</span>
        {item.delivery && <span>Email queue · {statusLabel(item.delivery.status)}</span>}
      </li>)}</ul>
      {!data.items.length && <p>No invitations have been issued.</p>}
    </>}
    {feedback.message && <p role="status">{feedback.message}</p>}
    {feedback.error && <p role="alert">{feedback.error}</p>}
  </>
}
