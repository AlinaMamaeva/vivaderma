import { useAssistantPreview } from '../context/ReleaseContext'
import { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AudioLines, Mic, Plus, RotateCcw, Square, Trash2 } from 'lucide-react'
import { authErrorMessage } from '../services/api/auth'
import { messagesKey } from '../services/api/messaging'
import { getVoiceStatus, transcribeRecording, type VoiceLanguage } from '../services/api/voice'
import styles from './VoiceComposer.module.scss'
import panels from './ComposerPanels.module.scss'
import controls from './VisitHistory.module.scss'
import actions from '../pages/admin/AdminWorkspace.module.scss'
import { useModalDialog } from '../hooks/useModalDialog'
import { LiveRecordingWaveform } from './LiveRecordingWaveform'
import { RecordingPlayback, recordingTime } from './RecordingPlayback'

const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/wav']
const maxBytes = 8 * 1024 * 1024
type Capture = { blob: Blob; url: string }
type Phase = 'idle' | 'permission' | 'recording' | 'stopping' | 'preview' | 'transcribing'

function appendTranscript(draft: string, transcript: string) {
  return draft && !draft.endsWith('\n') ? draft + '\n' + transcript : draft + transcript
}

function releaseTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop())
}

type Pending = {
  recording?: MediaRecorder
  stream?: MediaStream
  interval?: ReturnType<typeof setInterval>
  timer?: ReturnType<typeof setTimeout>
  url?: string
  transcript?: AbortController
}
function dispose(pending: Pending) {
  clearInterval(pending.interval)
  clearTimeout(pending.timer)
  if (pending.recording && pending.recording.state !== 'inactive') pending.recording.stop()
  releaseTracks(pending.stream)
  if (pending.url) URL.revokeObjectURL(pending.url)
  pending.transcript?.abort()
}

export function VoiceComposer({ userId, conversation, draft, changeDraft, disabled, focusDraft }: {
  userId: string; conversation: string; draft: string; changeDraft: (text: string) => void; disabled: boolean; focusDraft: () => void
}) {
  const reviewFirst = useAssistantPreview()
  const fieldId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const transcribeButton = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const status = useQuery({
    queryKey: [...messagesKey, userId, 'voice', conversation],
    queryFn: ({ signal }) => getVoiceStatus(userId, conversation, signal), retry: false,
  })
  const operation = useRef<Pending>({})
  const [phase, setPhase] = useState<Phase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [capture, setCapture] = useState<Capture>()
  const [language, setLanguage] = useState<VoiceLanguage>('auto')
  const [text, setText] = useState<string>()
  const [inserted, setInserted] = useState(false)
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const [error, setError] = useState('')
  const review = useModalDialog(text !== undefined, editor, transcribeButton)
  const maxSeconds = status.data?.maxSeconds ?? 120
  const mode = status.data?.mode
  const supported = typeof MediaRecorder !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
  const format = supported ? formats.find((type) => MediaRecorder.isTypeSupported(type)) : undefined

  function resetState() {
    const pending = operation.current
    operation.current = {}
    dispose(pending)
    setPhase('idle')
    setCapture(undefined)
    setInserted(false)
    setSeconds(0)
    setText(undefined)
    setError('')
  }

  useEffect(() => () => {
    const pending = operation.current
    operation.current = {}
    dispose(pending)
  }, [])

  function stopRecording(pending: Pending) {
    if (operation.current !== pending || pending.recording?.state !== 'recording') return
    clearTimeout(pending.timer)
    clearInterval(pending.interval)
    setPhase('stopping')
    pending.recording.stop()
    releaseTracks(pending.stream)
  }

  async function start() {
    if (!format || disabled || phase === 'permission' || !mode || mode === 'disabled') return
    if (conversation === 'staff-draft' && mode === 'openai' && !window.confirm('I agree to record only my own non-client dictation and send it to OpenAI for transcription. No client details or other voices. Continue?')) return
    resetState()
    const pending = operation.current
    setPhase('permission')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (operation.current !== pending) { releaseTracks(stream); return }
      pending.stream = stream
      const recording = new MediaRecorder(stream, { mimeType: format, audioBitsPerSecond: 48000 })
      pending.recording = recording
      const pieces: Blob[] = []
      let size = 0
      let saturated = false
      recording.ondataavailable = (event) => {
        if (operation.current !== pending || !event.data.size) return
        size += event.data.size
        if (size > maxBytes) { saturated = true; stopRecording(pending) }
        else pieces.push(event.data)
      }
      recording.onerror = () => {
        if (operation.current !== pending) return
        resetState()
        setError('Recording stopped because the microphone could not be read.')
      }
      recording.onstop = () => {
        releaseTracks(stream)
        if (operation.current !== pending) return
        clearInterval(pending.interval)
        clearTimeout(pending.timer)
        pending.recording = undefined
        pending.stream = undefined
        if (saturated || !size) {
          resetState()
          setError(saturated ? 'The recording exceeded the upload limit.' : 'The recording was empty. Try again.')
          return
        }
        const blob = new Blob(pieces, { type: recording.mimeType || format })
        pieces.length = 0
        pending.url = URL.createObjectURL(blob)
        const completed = { blob, url: pending.url }
        setCapture(completed)
        void transcribe(pending, completed, language, true)
      }
      const startedAt = performance.now()
      recording.start(200)
      setPhase('recording')
      pending.interval = setInterval(() => {
        setSeconds(Math.min(maxSeconds, Math.floor((performance.now() - startedAt) / 1000)))
      }, 200)
      // Leave room for the last encoded frame inside the server's strict duration limit.
      pending.timer = setTimeout(() => { setSeconds(maxSeconds); stopRecording(pending) }, maxSeconds * 1000 - 150)
    } catch (failure) {
      if (operation.current !== pending) return
      resetState()
      setError(failure instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(failure.name)
        ? 'Microphone permission was denied. Allow access in your browser and try again.'
        : 'The microphone could not be started. Check the device and try again.')
    }
  }

  async function transcribe(pending: Pending, audio: Capture, spokenLanguage: VoiceLanguage, append: boolean) {
    if (operation.current !== pending || pending.transcript || !mode || mode === 'disabled') return
    const controller = new AbortController()
    pending.transcript = controller
    setError('')
    setPhase('transcribing')
    try {
      const transcript = (await transcribeRecording(userId, conversation, audio.blob, spokenLanguage, controller.signal)).trim()
      if (operation.current !== pending || controller.signal.aborted) return
      if (!transcript) throw new Error('Transcription returned no text. Try again.')
      const value = appendTranscript(latestDraft.current, transcript)
      if (reviewFirst || mode === 'openai') {
        setPhase('preview')
        setText(transcript)
        return
      }
      if (!append || value.length > 4000) {
        setPhase('preview')
        setText(transcript)
        if (append) setError('The combined draft is over 4,000 characters. Shorten the transcript before adding it.')
        return
      }
      changeDraft(value)
      setInserted(true)
      setPhase('idle')
      requestAnimationFrame(focusDraft)
    } catch (failure) {
      if (operation.current !== pending || controller.signal.aborted) return
      setError(authErrorMessage(failure, 'Transcription failed. Try again.'))
      setPhase('preview')
      requestAnimationFrame(() => transcribeButton.current?.focus({ preventScroll: true }))
    } finally {
      if (pending.transcript === controller) pending.transcript = undefined
    }
  }

  function apply(append: boolean) {
    if (disabled || !text?.trim()) return
    const value = append ? appendTranscript(draft, text.trim()) : text.trim()
    if (value.length > 4000) { setError('The combined draft is over 4,000 characters. Shorten the transcript or draft.'); return }
    changeDraft(value)
    closePanel()
  }

  function cancelTranscription() {
    operation.current.transcript?.abort()
    operation.current.transcript = undefined
    setPhase('preview')
    requestAnimationFrame(() => transcribeButton.current?.focus({ preventScroll: true }))
  }

  function closePanel() {
    resetState()
    requestAnimationFrame(() => trigger.current?.focus())
  }

  if (status.isPending) return <p className={styles.notice} role="status">Checking dictation…</p>
  if (status.isError) return <p role="status">Could not check dictation. <button className={actions.secondary}
    type="button" onClick={() => void status.refetch()}>Try again</button></p>
  if (mode === 'disabled') return <p className={styles.notice} role="status"><Mic size={15} aria-hidden="true" /> {status.data?.reason === 'audio_tools_missing'
    ? 'The server cannot run FFmpeg or FFprobe. You can still type a message.'
    : 'Voice dictation is turned off on this server. You can still type a message.'}</p>
  if (!format) return <p className={styles.notice} role="status">Recording is unavailable in this browser.</p>

  const recording = phase === 'recording' || phase === 'stopping'
  if (phase === 'idle') return <>
    <button ref={trigger} className={panels.roundIcon} type="button" disabled={disabled} title="Voice Dictation"
      aria-label="Start voice recording" onClick={() => void start()}><Mic size={18} aria-hidden="true" /></button>
    {capture && <button className={panels.roundIcon} type="button" title="Recording options"
      aria-label="Recording options" disabled={disabled} onClick={() => {
        setPhase('preview')
        requestAnimationFrame(() => transcribeButton.current?.focus({ preventScroll: true }))
      }}><AudioLines size={17} aria-hidden="true" /></button>}
    {mode === 'mock' && <small className={panels.mockDot} title="Development mock · Fictional audio only">Mock</small>}
    {error && <p role="alert" className={panels.error}>{error}</p>}
  </>

  return <section data-voice-active className={`${panels.voiceInline} ${controls.visitForm}`} aria-label="Voice dictation">
    {(phase === 'permission' || recording) && <div className={panels.liveVoice}>
      <Mic size={17} aria-hidden="true" />
      <span className={panels.hint} role="status">{phase === 'permission' ? 'Waiting for microphone…' : phase === 'recording' ? 'Recording' : 'Finishing…'}</span>
      {recording && <>
        <time className={panels.timer}>{recordingTime(seconds)}</time>
        {operation.current.stream && <LiveRecordingWaveform stream={operation.current.stream} />}
        <button type="button" className={panels.roundIcon} disabled={phase !== 'recording'} title="Stop recording"
          aria-label="Stop recording" onClick={() => stopRecording(operation.current)}><Square size={17} aria-hidden="true" /></button>
      </>}
      <button type="button" className={panels.roundIcon} title="Discard recording" aria-label="Discard recording"
        onClick={closePanel}><Trash2 size={17} aria-hidden="true" /></button>
    </div>}
    {phase === 'transcribing' && <div className={panels.liveVoice}>
      <AudioLines size={17} aria-hidden="true" />
      <span className={panels.hint} role="status">Transcribing…</span>
      <button type="button" className={actions.secondary} onClick={cancelTranscription}>Cancel</button>
    </div>}
    {phase === 'preview' && capture && <>
      <RecordingPlayback key={capture.url} blob={capture.blob} url={capture.url} />
      <div className={panels.voiceActions}>
        <select aria-label="Spoken language" value={language}
          onChange={(event) => setLanguage(event.target.value as VoiceLanguage)}>
          <option value="auto">Auto-detect</option><option value="en">English</option><option value="ru">Russian</option>
        </select>
        <button type="button" className={panels.roundIcon} title="Retake" aria-label="Retake recording"
          disabled={disabled} onClick={() => void start()}><RotateCcw size={16} aria-hidden="true" /></button>
        <button type="button" className={panels.roundIcon} title="Discard" aria-label="Discard recording"
          onClick={closePanel}><Trash2 size={17} aria-hidden="true" /></button>
        <button ref={transcribeButton} className={actions.primary} type="button" disabled={disabled}
          onClick={() => void transcribe(operation.current, capture, language, !inserted)}>
          <AudioLines size={15} aria-hidden="true" />{error ? 'Retry' : 'Transcribe'}</button>
        <button className={actions.secondary} type="button" onClick={() => {
          if (!inserted) { closePanel(); return }
          setError('')
          setPhase('idle')
          requestAnimationFrame(focusDraft)
        }}>{inserted ? 'Done' : 'Cancel'}</button>
      </div>
    </>}
    {mode === 'mock' && <small className={panels.hint}>Development mock · Fictional audio only</small>}
    {text !== undefined && <dialog ref={review} className={`${panels.reviewDialog} ${panels.panel} ${controls.visitForm}`}
      aria-labelledby={fieldId + '-title'} onCancel={(event) => { event.preventDefault(); setText(undefined) }}>
      <h3 id={fieldId + '-title'}>Review transcript</h3>
      <textarea ref={editor} aria-label="Edit transcript" rows={4} value={text} maxLength={16000} onChange={(event) => setText(event.target.value)} />
      {error && <p role="alert" className={panels.error}>{error}</p>}
      <div className={panels.actions}>
        <button type="button" className={actions.secondary} onClick={() => setText(undefined)}>Cancel</button>
        {draft && <button type="button" className={actions.secondary} disabled={!text.trim() || disabled} onClick={() => apply(false)}>Replace Text</button>}
        <button type="button" className={actions.primary} disabled={!text.trim() || disabled} onClick={() => apply(true)}>
          <Plus size={16} aria-hidden="true" /> Add to Message</button>
      </div>
    </dialog>}
    {error && text === undefined && <p role="alert" className={panels.error}>{error}</p>}
  </section>
}
