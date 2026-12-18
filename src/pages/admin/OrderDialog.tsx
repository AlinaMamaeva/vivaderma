import { useRef, type FormEvent, type ReactNode } from 'react'
import { useModalDialog } from '../../hooks/useModalDialog'
import { authErrorMessage } from '../../services/api/auth'
import ui from './Orders.module.scss'

export function OrderDialog({ title, submit, busy, invalid, error, onClose, onSubmit, children }: {
  title: string; submit: string; busy: boolean; invalid?: boolean; error: Error | null
  onClose: () => void; onSubmit: (form: FormData) => Promise<unknown>; children: ReactNode
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, cancel)
  const locked = useRef(false)
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locked.current || busy || invalid) return
    locked.current = true
    try { await onSubmit(new FormData(event.currentTarget)) }
    catch { /* Mutation errors are shown in the open dialog. */ }
    finally { locked.current = false }
  }
  return <dialog ref={dialog} className={ui.dialog} aria-labelledby="order-action-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <h2 id="order-action-title">{title}</h2>
    <form onSubmit={handleSubmit}>
      <fieldset disabled={busy}>
        {children}
        <label>Reason<input name="reason" required pattern=".*\S.*" maxLength={250} /></label>
        {error && <p role="alert">{authErrorMessage(error, 'The request failed. Please try again.')}</p>}
        <div className={ui.actions}>
          <button type="button" ref={cancel} onClick={onClose}>Go back</button>
          <button type="submit" disabled={invalid} className={ui.primary}>{busy ? 'Saving…' : submit}</button>
        </div>
      </fieldset>
    </form>
  </dialog>
}
