import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../context/AuthContext'
import { useAssistantPreview, useClaudeScribe } from '../context/ReleaseContext'
import { useModalDialog } from '../hooks/useModalDialog'
import { apiClient } from '../services/api/client'
import type { WritingContext } from '../services/api/writing'
import panels from './ComposerPanels.module.scss'
import history from './VisitHistory.module.scss'
import actions from '../pages/admin/AdminWorkspace.module.scss'

type Props = {
  scope: WritingContext
  labels: string[]
  disabled: boolean
  apply: (fields: Record<string, string>) => void
}

// No generated facts or cross-field inference. Only explicitly labelled lines are accepted.
function parse(source: string, labels: string[]) {
  const fields: Record<string, string> = Object.create(null)
  for (const line of source.trim().split(/\r?\n/)) {
    if (!line.trim()) continue
    const colon = line.indexOf(':')
    const label = labels.find(item => item.toLowerCase() === line.slice(0, colon).trim().toLowerCase())
    const value = line.slice(colon + 1).trim()
    if (!label || colon < 1 || !value || fields[label] || value.length > 3000) return null
    if (label === 'Morning' || label === 'Evening') {
      const parts = value.split('|').map(v => v.trim())
      if (parts.length !== 4 || !parts[0] || parts[0].length > 120 || parts[1].length > 80 ||
          parts[2].toLowerCase() !== 'daily' || !parts[3]) return null
    }
    fields[label] = value
  }
  return Object.keys(fields).length ? fields : null
}

export function ClinicalScribe(props: Props) {
  const claude = useClaudeScribe()
  const enabled = useAssistantPreview() || claude
  const { user } = useAuth()
  if (!enabled || user?.staffRole !== 'OWNER') return null
  return <Draft key={[user.id, props.scope.context, props.scope.patientId, props.scope.id].join(':')} {...props} actor={user.id} />
}

function Draft({ actor, scope, labels, disabled, apply }: Props & { actor: string }) {
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const dialog = useModalDialog(open, field, trigger)
  const title = useId()
  const fields = parse(source, labels)
  useEffect(() => () => request.current?.abort(), [])
  function close() {
    request.current?.abort()
    request.current = null
    setOpen(false)
    setSource('')
    setReviewed(false)
    setBusy(false)
    setFailed(false)
  }
  const external = useClaudeScribe() && scope.context !== 'message'
  async function classify() {
    if (!external || request.current || disabled) return
    const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setReviewed(false)
    setFailed(false)
    try {
      const { data } = await apiClient.post<{ labels: string[] }>('/admin/writing/classify', { ...scope, lines }, {
        signal: controller.signal, headers: { 'X-Private-Identity': actor },
      })
      if (controller.signal.aborted) return
      const proposal = lines.map((line, i) => data.labels[i] + ': ' + line).join('\n')
      if (!parse(proposal, labels)) throw new Error()
      setSource(proposal)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false) }
    }
  }
  async function insert() {
    if (!fields || !reviewed || disabled || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      await apiClient.post('/admin/writing/scribe', scope, {
        signal: controller.signal, headers: { 'X-Private-Identity': actor },
      })
      if (controller.signal.aborted) return
      apply(fields)
      close()
    } catch {
      if (controller.signal.aborted) return
      request.current = null
      setBusy(false)
      setFailed(true)
    }
  }
  return <>
    <button type="button" className={actions.secondary} ref={trigger}
      disabled={disabled || !labels.length} onClick={() => setOpen(true)}>Scribe</button>
    {open && createPortal(<dialog ref={dialog} className={panels.reviewDialog + ' ' + panels.panel + ' ' + history.visitForm}
      aria-labelledby={title} onCancel={event => { event.preventDefault(); close() }}>
      <h3 id={title}>Review {scope.context} draft</h3>
      <p>Enter one labelled line per empty field. Only your text is copied. Check the destination before applying.</p>
      <p>{labels.join(' · ')}</p>
      {scope.context === 'plan' && <p>Use Morning or Evening followed by a colon and product | amount | daily | instructions. Set other schedules manually.</p>}
      <label>Fictional clinician notes<textarea ref={field} rows={6} maxLength={8000} value={source}
        placeholder={labels[0] + ': …'} disabled={busy}
        onChange={e => { setSource(e.target.value); setReviewed(false); setFailed(false) }} /></label>
      {external && !fields && <><p>Send only fictional, unlabelled lines to Claude. Exclude identifiers, private notes and routines. Review each suggested label.</p>
        <button type="button" className={actions.secondary} disabled={busy || disabled || !source.trim() || source.includes(':')}
          onClick={() => void classify()}>Send to Claude for labels</button></>}
      {source && !fields && <p role="status">Check the labels and values. Use each label once and separate it from the text with a colon.</p>}
      {fields && <><dl>{Object.entries(fields).map(([key, value]) => <div key={key}>
        <dt><strong>{key}</strong></dt><dd style={{ overflowWrap: 'anywhere' }}>{value}</dd>
      </div>)}</dl>
      <label><input type="checkbox" checked={reviewed} disabled={busy} onChange={e => setReviewed(e.target.checked)} />
        I checked the patient, facts, dates, amounts and private fields.</label></>}
      {failed && <p role="alert">Could not verify the draft. Check access and label each available field manually.</p>}
      <div className={panels.actions}>
        <button type="button" className={actions.secondary} onClick={close}>Cancel</button>
        <button type="button" className={actions.primary} disabled={!fields || !reviewed || busy || disabled}
          onClick={() => void insert()}>Apply to draft</button>
      </div>
    </dialog>, document.body)}
  </>
}
