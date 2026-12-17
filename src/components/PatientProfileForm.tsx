import { useState, type FormEvent } from 'react'
import { authErrorMessage } from '../services/api/auth'
import type { PatientProfile, ProfileInput } from '../types/patients'
import styles from './PatientProfileForm.module.scss'

type ProfileFormProps = {
  profile?: PatientProfile
  editableEmail: boolean
  appearance?: { form: string; submit: string; success: string }
  onSave: (input: ProfileInput) => Promise<void>
}

export function PatientProfileForm({ profile, editableEmail, appearance, onSave }: ProfileFormProps) {
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<{ error: boolean; text: string }>()
  const current = profile

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return

    const data = new FormData(event.currentTarget)
    const input: ProfileInput = {
      fullName: String(data.get('fullName') ?? '').trim(),
      phone: String(data.get('phone') ?? '').trim(),
    }
    if (editableEmail) input.email = String(data.get('email') ?? '').trim()
    setPending(true)
    setResult(undefined)
    try {
      await onSave(input)
      setResult({ error: false, text: 'Profile saved.' })
    } catch (error) {
      setResult({ error: true, text: authErrorMessage(error, 'Could not save the profile. Please try again.') })
    } finally {
      setPending(false)
    }
  }

  return (
    <form className={appearance?.form ?? styles.form} onSubmit={submit} aria-busy={pending} onChange={() => setResult(undefined)}>
      <fieldset disabled={pending}>
        <label>Full name
          <input name="fullName" defaultValue={current?.fullName ?? ''} autoComplete="name" maxLength={120} pattern=".*\S.*" required />
        </label>
        <label>Email address
          <input type="email" name="email" defaultValue={current?.email ?? ''} autoComplete="email" maxLength={254} readOnly={!editableEmail} required />
        </label>
        {!editableEmail && <p className={styles.hint}>Account email changes will require verification.</p>}
        <label>Phone number
          <input type="tel" name="phone" defaultValue={current?.phone ?? ''} autoComplete="tel" maxLength={32} pattern="\+?(?:[ .\(\)\-]*[0-9]){7,15}[ .\(\)\-]*" />
        </label>
        <button className={appearance?.submit} type="submit">{pending ? 'Saving…' : appearance ? 'Save Changes' : current ? 'Save profile' : 'Create patient'}</button>
      </fieldset>
      {result && <p role={result.error ? 'alert' : 'status'} className={result.error ? styles.error : appearance?.success}>{result.text}</p>}
    </form>
  )
}
