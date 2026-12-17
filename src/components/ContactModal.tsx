import { useId, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { useModalDialog } from '../hooks/useModalDialog'
import { submitContact } from '../services/api/contact'
import styles from './ContactModal.module.scss'

const subjects = [
  'General Inquiry',
  'Treatment Questions',
  'Skincare Products',
  'Acne Program',
  'Other',
]

type ContactModalProps = {
  open: boolean
  onClose: () => void
}

export function ContactModal({ open, onClose }: ContactModalProps) {
  const nameRef = useRef<HTMLInputElement>(null)
  const dialogRef = useModalDialog(open, nameRef)
  const backdropPress = useRef(false)
  const pending = useRef(false)
  const titleId = useId()
  const descriptionId = useId()
  const noticeId = useId()
  const [sending, setSending] = useState(false)
  const [status, setStatus] = useState<{ kind: 'success' | 'error'; message: string }>()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return

    const form = event.currentTarget
    const message = form.elements.namedItem('message')

    if (message instanceof HTMLTextAreaElement && !message.value.trim()) {
      message.setCustomValidity('Please enter a message.')
      message.reportValidity()
      return
    }

    const data = new FormData(form)
    pending.current = true
    setSending(true)
    setStatus(undefined)
    try {
      await submitContact({
        fullName: String(data.get('name') ?? ''),
        email: String(data.get('email') ?? ''),
        subject: String(data.get('subject') ?? ''),
        message: String(data.get('message') ?? ''),
      })
      form.reset()
      setStatus({ kind: 'success', message: 'Your message has been received' })
    } catch (error) {
      setStatus({
        kind: 'error',
        message: error instanceof Error ? error.message : 'We could not send your message. Please try again.',
      })
    } finally {
      pending.current = false
      setSending(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onPointerDown={(event) => {
        backdropPress.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (backdropPress.current && event.target === event.currentTarget) onClose()
        backdropPress.current = false
      }}
    >
      <div className={styles.panel}>
        <button type="button" className={styles.close} aria-label="Close contact form" onClick={onClose}>
          <X size={22} aria-hidden="true" />
        </button>
        <h2 id={titleId}>Get in Touch</h2>
        <p id={descriptionId}>Have a question? We'd love to hear from you.</p>

        <form className={styles.form} onSubmit={submit} onChange={() => setStatus(undefined)} aria-busy={sending}>
          <fieldset disabled={sending}>
            <label>
              Full Name
              <input ref={nameRef} name="name" autoComplete="name" required pattern=".*\S.*" maxLength={120} />
            </label>
            <label>
              Email Address
              <input name="email" type="email" autoComplete="email" required maxLength={254} />
            </label>
            <label>
              Subject
              <select name="subject" required defaultValue="">
                <option value="" disabled>Select a subject</option>
                {subjects.map((subject) => <option key={subject}>{subject}</option>)}
              </select>
            </label>
            <label>
              Message
              <textarea name="message" rows={4} required maxLength={2000} onChange={(event) => event.currentTarget.setCustomValidity('')} />
            </label>
          </fieldset>
          <p className={styles.notice} id={noticeId}>Please do not include sensitive medical information in your message.</p>
          <button className={styles.submit} type="submit" aria-describedby={noticeId} disabled={sending}>
            {sending ? 'Sending…' : 'Send Message'}
          </button>
          <div className={styles.status} data-kind={status?.kind} role="status">{status?.message}</div>
        </form>
      </div>
    </dialog>
  )
}
