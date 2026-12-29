import { useHostedAI, useAssistantPreview, useClinicalPreview } from '../context/ReleaseContext'
import { useEffect, useId, useRef, useState, type ComponentProps } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useModalDialog } from '../hooks/useModalDialog'
import { useAuth } from '../context/AuthContext'
import { authErrorMessage } from '../services/api/auth'
import { getWritingOverview, suggestWriting, writingKey, writingLabels, type WritingAction, type WritingContext, type WritingSuggestion } from '../services/api/writing'
import styles from './WritingAssistant.module.scss'
import panels from './ComposerPanels.module.scss'
import controls from './VisitHistory.module.scss'
import actions from '../pages/admin/AdminWorkspace.module.scss'

type TextSelection = { start: number; end: number }
const numbers = (text: string) => JSON.stringify(text.match(/\p{N}+(?:[.,:/–-]\p{N}+)*/gu) ?? [])
function Editor({ userId, scope, value, change, maxLength, disabled, selection, compactLabel }: {
  compactLabel?: string; userId: string; scope: WritingContext; value: string; change: (text: string) => void; maxLength: number; disabled?: boolean; selection?: TextSelection
}) {
  const liveText = useHostedAI().text
  const field = useId()
  const inComposer = scope.context === 'message'
  const toggle = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const cancelReview = useRef<HTMLButtonElement>(null)
  const reviewDialog = useModalDialog(review, cancelReview, toggle)
  const [action, setAction] = useState<WritingAction>('grammar')
  const [source, setSource] = useState<{ draft: string; start: number; end: number }>()
  const original = source?.draft.slice(source.start, source.end) ?? ''
  const useSelection = selection && selection.start < selection.end && selection.end <= value.length
  const range = useSelection ? selection : { start: 0, end: value.length }
  const selectedText = value.slice(range.start, range.end)
  const selectionText = selectedText.trim()
  const selected = {
    start: range.start + selectedText.length - selectedText.trimStart().length,
    end: range.start + selectedText.trimEnd().length,
  }
  const [result, setResult] = useState<WritingSuggestion>()
  const [text, setText] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const active = useRef<AbortController | null>(null)
  const clinical = !['contact', 'product', 'treatment'].includes(scope.context)
  const status = useQuery({ queryKey: [...writingKey, userId], queryFn: ({ signal }) => getWritingOverview(userId, signal),
    enabled: open, staleTime: 30000, retry: false })
  const mode = scope.context === 'contact' ? status.data?.contact : clinical ? status.data?.clinical : status.data?.nonclinical
  const stale = !!source && value !== source.draft
  const dates = (s: string) => JSON.stringify(s.toLowerCase().match(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|yesterday)\b|(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр|сегодня|вчера|завтра)\p{L}*/gu) ?? [])
  const numericChange = numbers(original) !== numbers(text) || (dates(original) !== dates(text))
  const limit = Math.min(maxLength - value.length + original.length, status.data?.maxOutput ?? maxLength)
  const updatedDraft = source ? source.draft.slice(0, source.start) + text.trim() + source.draft.slice(source.end) : text.trim()
  useEffect(() => () => {
    const controller = active.current
    active.current = null
    controller?.abort()
  }, [])

  function discard(close = false) {
    const controller = active.current
    active.current = null
    controller?.abort()
    setSource(undefined)
    setResult(undefined)
    setText('')
    setError('')
    setPending(false)
    setReviewed(false)
    if (close) { setReview(false); setOpen(false); toggle.current?.focus() }
  }

  async function generate(chosen: WritingAction = action) {
    if (active.current || !selectionText.trim() || !mode || mode === 'disabled' || disabled) return
    const controller = new AbortController()
    active.current = controller
    setSource({ draft: value, ...selected })
    setResult(undefined)
    setText('')
    setReviewed(false)
    setPending(true)
    setError('')
    try {
      const suggestion = await suggestWriting(userId, { ...scope, text: selectionText, action: chosen }, controller.signal)
      if (active.current === controller) { setResult(suggestion); setText(suggestion.suggestion) }
    } catch (failure) {
      if (active.current === controller && !controller.signal.aborted) setError(authErrorMessage(failure, 'Could not get a suggestion.'))
    } finally {
      if (active.current === controller) { active.current = null; setPending(false) }
    }
  }

  const suggestionFields = result && <>
          <div className={styles.compare}>
            <div><strong>Original text</strong><p>{original}</p></div>
            <div><label htmlFor={field + '-suggestion'}>Edit suggestion</label>
              <textarea id={field + '-suggestion'} rows={4} value={text} onChange={(event) => { setText(event.target.value); setReviewed(false) }} />
            </div>
          </div>
          {stale && <p role="alert">The draft changed. Regenerate the suggestion before applying it.</p>}
          {result.warnings.map((warning) => <p key={warning} role="status">{warning}</p>)}
          {numericChange && <p role="alert">Restore the original numbers and dates before applying.</p>}
          {text.length > limit && <p role="alert">Shorten the suggestion to {limit} characters.</p>}
          {(liveText || clinical || result.warnings.length > 0) && <label className={styles.confirm}>
            <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
            I reviewed this suggestion against the original.
          </label>}
  </>

  useEffect(() => {
    if (!inComposer || !open || review) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') { setOpen(false); toggle.current?.focus() }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [inComposer, open, review])

  if (inComposer) return <div ref={menu} className={styles.menuAnchor} data-composer-idle>
    <button ref={toggle} type="button" className={panels.roundIcon} title="AI Assistant"
      aria-label="AI Assistant" aria-expanded={open && !review} aria-controls={field + '-actions'} disabled={disabled}
      onClick={() => setOpen(!open)}><Sparkles size={18} aria-hidden="true" /></button>
    {open && !review && <div id={field + '-actions'} className={styles.actionMenu} role="group" aria-label="AI writing actions">
      {mode === 'mock' && <small>Development mock · Fictional text only</small>}
      {mode === 'claude' && <small>Claude · {liveText ? 'Catalogue copy only. No client information.' : 'Fictional text only. Remove all identifiers.'}</small>}
      {status.isPending && <p role="status">Checking availability…</p>}
      {status.isError && <p role="alert">Could not check availability. <button type="button" onClick={() => void status.refetch()}>Try again</button></p>}
      {mode === 'disabled' && <p>Writing assistance is turned off.</p>}
      {mode && mode !== 'disabled' && <>
        {!selectionText && <p>Enter your points to draft a message or edit your text.</p>}
        {selectionText.length > (status.data?.maxInput ?? maxLength) && <p>Shorten the draft or select a smaller excerpt.</p>}
        {Object.entries(writingLabels).filter(([key]) => !liveText || key !== 'draft').map(([key, label]) => <button type="button" key={key}
          disabled={!selectionText || selectionText.length > (status.data?.maxInput ?? maxLength)}
          onClick={() => {
            const chosen = key as WritingAction
            setAction(chosen)
            setReview(true)
            void generate(chosen)
          }}>{label}</button>)}
      </>}
    </div>}
    {review && <dialog ref={reviewDialog} className={`${panels.reviewDialog} ${panels.panel} ${controls.visitForm}`}
      aria-labelledby={field + '-review-title'} onCancel={(event) => { event.preventDefault(); discard(true) }}>
      <h3 id={field + '-review-title'}>{writingLabels[action]}</h3>
      {pending && <p role="status">Preparing suggestion…</p>}
      {error && <p role="alert">{error}</p>}
      {suggestionFields}
      <div className={panels.actions}>
        <button ref={cancelReview} className={actions.secondary} type="button" onClick={() => discard(true)}>Cancel</button>
        {error && <button className={actions.secondary} type="button" onClick={() => void generate()}>Try again</button>}
        <button className={actions.primary} type="button"
          disabled={!result || disabled || stale || numericChange || !text.trim() || text.length > limit || !reviewed}
          onClick={() => { change(updatedDraft); discard(true) }}>Apply</button>
      </div>
    </dialog>}
  </div>

  const compactToggle = compactLabel && <button ref={toggle} type="button" className={styles.compactToggle} disabled={disabled}
    aria-label={`AI Assistant for ${compactLabel}`} aria-expanded={open} aria-controls={field + '-panel'}
    onClick={() => open ? discard(true) : setOpen(true)}>
    <Sparkles size={15} aria-hidden="true" /> AI Assistant
  </button>

  return <>{compactToggle}<section id={field + '-panel'} className={styles.panel} aria-label={compactLabel ? `AI writing assistant for ${compactLabel}` : 'AI writing assistant'}
    hidden={!!compactLabel && !open}>
    {!open && !compactLabel ? <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
      <Sparkles size={17} aria-hidden="true" /> AI Assistant
    </button> : open && <>
      <div className={styles.actions}>
        <strong><Sparkles size={17} aria-hidden="true" /> AI Assistant</strong>
        <button type="button" onClick={() => discard(true)}>Close assistant</button>
      </div>
      {status.isPending && <p role="status">Checking availability…</p>}
      {status.isError && <p role="alert">Could not check writing assistance for this editor. <button type="button" onClick={() => void status.refetch()}>Try again</button></p>}
      {mode === 'disabled' && <p>Writing assistance is turned off for this editor. You can still write and send your own text.</p>}
      {mode && mode !== 'disabled' && <>
        {mode === 'mock' && <p>Development mock · Use fictional content only. Translation uses fixed examples.</p>}
        {mode === 'claude' && <p>Claude receives only the selected draft text. {liveText ? 'Do not include client information. Review before applying.' : 'Use fictional content without identifiers.'}</p>}
        {useSelection && !result && !pending && <p>Editing selected text: {selectionText}</p>}
        {clinical && <p>Review names, quantities, frequency, warnings and all instructions before applying.</p>}
        <div className={styles.actions}>
          <label htmlFor={field + '-action'}>Writing action</label>
          <select id={field + '-action'} value={action} disabled={pending} onChange={(event) => {
            discard(); setAction(event.target.value as WritingAction)
          }}>{Object.entries(writingLabels).filter(([key]) => key !== 'draft').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          <button type="button" disabled={pending || disabled || !selectionText.trim() || selectionText.trim().length > status.data!.maxInput}
            onClick={() => void generate()}>{result || error ? 'Regenerate' : 'Get suggestion'}</button>
          {(pending || result || error) && <button type="button" onClick={() => discard()}>{pending ? 'Cancel request' : 'Discard'}</button>}
        </div>
        {selectionText.trim().length > status.data!.maxInput && <p>Shorten the selected text to {status.data!.maxInput} characters first.</p>}
        {pending && <p role="status">Preparing suggestion…</p>}
        {error && <p role="alert">{error}</p>}
        {result && <>
          {suggestionFields}
          <button type="button" disabled={disabled || stale || numericChange || !text.trim() || text.length > limit ||
            ((liveText || clinical || !!result.warnings.length) && !reviewed)}
            onClick={() => { change(updatedDraft); discard(true) }}>Apply Suggestion</button>
        </>}
      </>}
    </>}
  </section></>
}

export function WritingAssistant(props: Omit<ComponentProps<typeof Editor>, 'userId'>) {
  const { user } = useAuth()
  const hosted = useHostedAI()
  const assistant = useAssistantPreview() || hosted.text
  if ((useClinicalPreview() && !assistant) || user?.staffRole !== 'OWNER') return null
  if ((hosted.text || hosted.voice) && (!hosted.text || !['product','treatment'].includes(props.scope.context))) return null
  return <Editor key={[user.id, props.scope.context, props.scope.patientId, props.scope.id].join(':')} userId={user.id} {...props} />
}

export function AssistedTextarea({ label, scope, className, value, onValue, onEdit, compact = false, ...props }: {
  label: string; scope: WritingContext; className?: string; value?: string; onValue?: (value: string) => void; onEdit?: () => void
  compact?: boolean; placeholder?: string; name?: string; defaultValue?: string; maxLength: number; rows?: number; required?: boolean
}) {
  const { defaultValue, ...textarea } = props
  const [selection, setSelection] = useState<TextSelection>()
  const [local, setLocal] = useState(defaultValue ?? '')
  const current = value ?? local
  const change = (text: string) => {
    (onValue ?? setLocal)(text)
    onEdit?.()
  }
  const id = useId()
  const field = <textarea {...textarea} id={id} value={current}
    onSelect={(event) => setSelection({ start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd })}
    onChange={(event) => { setSelection(undefined); change(event.target.value) }} />
  const assistant = <WritingAssistant scope={scope} value={current} change={(text) => { setSelection(undefined); change(text) }}
    maxLength={props.maxLength} selection={selection} compactLabel={compact ? label : undefined} />
  return <div className={className}>
    {compact ? <div className={styles.fieldControls}>
      <label htmlFor={id}>{label}</label>{field}{assistant}
    </div> : <><label>{label}{field}</label>{assistant}</>}
  </div>
}
