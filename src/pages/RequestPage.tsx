import { useState, type FormEvent } from 'react'
import { clinicContact } from '../clinicContact'
import { usePublicRelease } from '../context/ReleaseContext'
import { submitCallback } from '../services/api/callbacks'
import styles from './RequestPage.module.scss'

export function RequestPage() {
  const publicOnly = usePublicRelease()
  const [sending, setSending] = useState(false)
  const [reference, setReference] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return

    const form = new FormData(event.currentTarget)
    setSending(true)
    setError('')
    try {
      const result = await submitCallback({
        name: String(form.get('name') ?? ''),
        email: String(form.get('email') ?? ''),
        phone: String(form.get('phone') ?? ''),
      })
      setReference(result.id)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'We could not connect. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <main className={styles.page}>
      <h1>Contact Us</h1>
      <p className={styles.intro}>
        We’d love to help you on your skincare journey. For questions, appointment requests,
        or product inquiries, reach out by text, email, or Instagram DM.
      </p>
      <address className={styles.contacts}>
        <div>
          <span>Text message</span>
          <a href={`sms:${clinicContact.phone}`}>{clinicContact.phoneLabel}</a>
        </div>
        <div>
          <span>Email</span>
          <a href={`mailto:${clinicContact.email}`}>{clinicContact.email}</a>
        </div>
        <div>
          <span>Instagram</span>
          <a href={clinicContact.instagramUrl}>{clinicContact.instagramHandle}</a>
        </div>
      </address>
      {publicOnly ? <p>Online forms and appointment booking are currently unavailable. Please avoid sending sensitive information through general contact channels.</p> : reference ? (
        <div role="status">
          <p>Your callback request was received.</p>
          <p className={styles.reference}>Reference {reference}</p>
        </div>
      ) : (
        <>
          <h2 className={styles.contactHeading}>Request a callback</h2>
          <p>Leave your details and we’ll get back to you.</p>
          <form onSubmit={submit} className={styles.form}>
            <fieldset disabled={sending}>
              <label>Full name<input name="name" autoComplete="name" maxLength={120} required /></label>
              <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
              <label>Phone<input name="phone" type="tel" autoComplete="tel" maxLength={32} required /></label>
              <button type="submit">{sending ? 'Sending…' : 'Request Callback'}</button>
            </fieldset>
            {error && <p role="alert">{error}</p>}
          </form>
        </>
      )}
    </main>
  )
}
