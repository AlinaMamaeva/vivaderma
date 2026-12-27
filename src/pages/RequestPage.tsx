import { useState, type FormEvent } from 'react'
import { CheckCircle2, Info, Mail, MessageCircle } from 'lucide-react'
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
    if (publicOnly || sending) return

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
      <header className={styles.heading}>
        <h1>Contact Us</h1>
        <p className={styles.intro}>
          We're here to support your skincare journey. Get in touch with us for appointments, treatments, and product inquiries.
        </p>
      </header>
      <div className={styles.columns}>
        <section className={`${styles.card} ${styles.contactCard}`} aria-labelledby="contact-information-heading">
          <h2 id="contact-information-heading">Contact information</h2>
          <address className={styles.contacts}>
            <a className={styles.contactLink} href={`sms:${clinicContact.phone}`}>
              <span className={styles.icon}><MessageCircle size={23} strokeWidth={1.6} aria-hidden="true" /></span>
              <span className={styles.contactDetails}>
                <span className={styles.contactLabel}>Text message</span>
                <span className={styles.contactValue}>{clinicContact.phoneLabel}</span>
              </span>
            </a>
            <a className={styles.contactLink} href={`mailto:${clinicContact.email}`}>
              <span className={styles.icon}><Mail size={23} strokeWidth={1.6} aria-hidden="true" /></span>
              <span className={styles.contactDetails}>
                <span className={styles.contactLabel}>Email</span>
                <span className={styles.contactValue}>{clinicContact.email}</span>
              </span>
            </a>
            <a className={styles.contactLink} href={clinicContact.instagramUrl}>
              <span className={styles.icon}>
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.6" />
                  <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.6" />
                  <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
                </svg>
              </span>
              <span className={styles.contactDetails}>
                <span className={styles.contactLabel}>Instagram</span>
                <span className={styles.contactValue}>{clinicContact.instagramHandle}</span>
              </span>
            </a>
          </address>
        </section>
        <section className={`${styles.card} ${styles.callbackCard}`} aria-labelledby="callback-heading">
          <h2 id="callback-heading">Request a callback</h2>
          {publicOnly ? (
            <>
              <div className={styles.unavailable}>
                <Info size={22} strokeWidth={1.7} aria-hidden="true" />
                <div>
                  <p><strong>For appointments, <a href="https://portal.vivadermaclinic.com/book-appointment">request a time online</a>.</strong></p>
                  <p>Please use the direct contact methods listed here.</p>
                </div>
              </div>
              <p className={styles.privacy}>Please avoid sending sensitive information through general contact channels.</p>
            </>
          ) : reference ? (
            <div className={styles.success} role="status">
              <CheckCircle2 size={25} strokeWidth={1.7} aria-hidden="true" />
              <div>
                <p>Your callback request was received.</p>
                <p className={styles.reference}>Reference {reference}</p>
              </div>
            </div>
          ) : (
            <>
              <p className={styles.description}>Leave your details and we’ll get back to you.</p>
              <form onSubmit={submit} className={styles.form} aria-busy={sending} aria-describedby="callback-privacy">
                <fieldset disabled={sending}>
                  <label>Full name<input name="name" autoComplete="name" maxLength={120} required /></label>
                  <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
                  <label>Phone<input name="phone" type="tel" autoComplete="tel" maxLength={32} required /></label>
                  <button type="submit">{sending ? 'Sending…' : 'Request Callback'}</button>
                </fieldset>
                {error && <p className={styles.error} role="alert">{error}</p>}
                <p className={styles.privacy} id="callback-privacy">Please avoid sending sensitive information through general contact channels.</p>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
