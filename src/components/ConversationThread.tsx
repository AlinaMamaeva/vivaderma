import { useAssistantPreview, useMessagingPreview } from '../context/ReleaseContext'
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { ArrowDown, Check, CircleAlert, MessageCircle, Send, ShieldCheck } from 'lucide-react'
import { InitialsAvatar } from '../pages/admin/AdminWorkspace'
import actions from '../pages/admin/AdminWorkspace.module.scss'
import { authErrorMessage } from '../services/api/auth'
import { getConversation, markConversationRead, messagesKey, notificationsKey, sendConversationMessage, type MessagingIdentity } from '../services/api/messaging'
import styles from './PatientMessaging.module.scss'
import panels from './ComposerPanels.module.scss'

const ClinicalScribe = lazy(() => import('./ClinicalScribe').then(({ ClinicalScribe }) => ({ default: ClinicalScribe })))
const WritingAssistant = lazy(() => import('./WritingAssistant').then(({ WritingAssistant }) => ({ default: WritingAssistant })))

const VoiceComposer = lazy(() => import('./VoiceComposer').then(({ VoiceComposer }) => ({ default: VoiceComposer })))

export function MessagingNotice() {
  return <p className={styles.notice}><CircleAlert size={15} aria-hidden="true" /><span>Messages are not monitored continuously. If you have a medical emergency, call emergency services.</span></p>
}

export function messageDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' })
const timeFormat = new Intl.DateTimeFormat('en-US', { timeStyle: 'short' })

function visibleAnchor(panel: HTMLElement) {
  const top = panel.getBoundingClientRect().top
  const first = [...panel.querySelectorAll<HTMLElement>('[data-message-id]')]
    .find((message) => message.getBoundingClientRect().bottom > top)
  return first?.dataset.messageId ? { id: first.dataset.messageId, offset: first.getBoundingClientRect().top - top } : undefined
}

export function ConversationThread({ actor, id }: { actor: MessagingIdentity; id: string }) {
  const client = useQueryClient()
  const assistant = useAssistantPreview()
  const communications = useMessagingPreview()
  const key = [...messagesKey, actor.id, 'thread', id]
  const [draft, setDraft] = useState('')
  const [selection, setSelection] = useState<{ start: number; end: number }>()
  const requestId = useRef<string | undefined>(undefined)
  const submitting = useRef(false)
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const lastMessageId = useRef<string | undefined>(undefined)
  const [below, setBelow] = useState(false)
  const [newBelow, setNewBelow] = useState(false)
  const prepend = useRef<ReturnType<typeof visibleAnchor>>(undefined)
  const readingAnchor = useRef<ReturnType<typeof visibleAnchor>>(undefined)
  const acknowledged = useRef(new Set<string>())
  const reading = useRef(false)
  const thread = useInfiniteQuery({
    queryKey: key, initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) => getConversation(actor, id, pageParam, signal),
    getNextPageParam: (last) => last.before,
    refetchInterval: 12_000, refetchIntervalInBackground: false, retry: false,
  })
  const refresh = () => client.invalidateQueries({ queryKey: [...messagesKey, actor.id] })
  const send = useMutation({ mutationFn: ({ text, key }: { text: string; key: string }) => sendConversationMessage(actor, id, text, key) })
  const read = useMutation({
    mutationFn: (viewed: string[]) => markConversationRead(actor, id, viewed),
    onSuccess: async (_result, viewed) => {
      viewed.forEach((messageId) => acknowledged.current.add(messageId))
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: [...notificationsKey, actor.id] })])
    },
  })
  const newest = thread.data?.pages[0]
  const last = newest?.items.at(-1)
  const items = useMemo(() => [...(thread.data?.pages ?? [])].reverse().flatMap((page) => page.items), [thread.data])
  const { mutateAsync: saveRead, reset: resetRead, isError: readFailed, isPending: readPending } = read

  function jumpToLatest() {
    const panel = viewport.current
    follow.current = true
    prepend.current = undefined
    readingAnchor.current = undefined
    if (panel) panel.scrollTop = panel.scrollHeight
    setBelow(false)
    setNewBelow(false)
  }

  useLayoutEffect(() => {
    const panel = viewport.current
    if (!panel || !thread.data || thread.isFetchingNextPage) return
    const anchor = prepend.current ?? (!follow.current ? readingAnchor.current : undefined)
    if (anchor) {
      const element = panel.querySelector<HTMLElement>(`[data-message-id="${anchor.id}"]`)
      if (element) panel.scrollTop += element.getBoundingClientRect().top - panel.getBoundingClientRect().top - anchor.offset
      prepend.current = undefined
      readingAnchor.current = visibleAnchor(panel)
    } else if (follow.current) {
      jumpToLatest()
    }
    if (!follow.current && lastMessageId.current && last?.id !== lastMessageId.current && last?.senderRole !== actor.role) {
      setNewBelow(true)
    }
    lastMessageId.current = last?.id
  }, [actor.role, last?.id, last?.senderRole, thread.data, thread.isFetchingNextPage])

  useEffect(() => {
    const panel = viewport.current
    if (!panel || !newest?.unread || readFailed || readPending) return
    const candidates = new Set(items.filter((message) => message.senderRole !== actor.role && !message.viewed &&
      !acknowledged.current.has(message.id)).map(({ id: messageId }) => messageId))
    const visible = new Set<string>()
    let timer: ReturnType<typeof setTimeout>
    let disposed = false

    function schedule() {
      clearTimeout(timer)
      if (document.visibilityState !== 'visible' || !visible.size || reading.current) return
      timer = setTimeout(() => {
        const viewed = [...visible].filter((messageId) => !acknowledged.current.has(messageId)).slice(0, 50)
        if (disposed || document.visibilityState !== 'visible' || !viewed.length || reading.current) return
        reading.current = true
        void saveRead(viewed).catch(() => {}).finally(() => { reading.current = false })
      }, 180)
    }

    // A bubble's timestamp sits at its end, so a long message counts after its end comes into view.
    // The browser viewport and the history panel both clip observed timestamps.
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const messageId = (entry.target as HTMLElement).dataset.readMarker
        if (!messageId) continue
        if (entry.isIntersecting && entry.intersectionRatio >= 0.75) visible.add(messageId)
        else visible.delete(messageId)
      }
      schedule()
    }, { threshold: 0.75 })

    for (const marker of panel.querySelectorAll<HTMLElement>('[data-read-marker]')) {
      if (candidates.has(marker.dataset.readMarker ?? '')) observer.observe(marker)
    }
    document.addEventListener('visibilitychange', schedule)
    return () => {
      disposed = true
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [actor.role, items, newest?.unread, readFailed, readPending, saveRead])

  const draftInput = useRef<HTMLTextAreaElement>(null)

  function editDraft(value: string) {
    setDraft(value)
    setSelection(undefined)
    requestId.current = undefined
    send.reset()
  }

  async function submit() {
    if (!draft.trim() || submitting.current) return
    submitting.current = true
    requestId.current ??= crypto.randomUUID()
    try {
      await send.mutateAsync({ text: draft, key: requestId.current })
      setDraft('')
      requestId.current = undefined
      jumpToLatest()
      await refresh()
    } catch { /* Feedback is rendered under the composer. */ }
    finally { submitting.current = false }
  }

  return <section className={styles.thread} aria-label="Conversation">
    <header className={styles.threadHeader}>
      <div className={styles.person}>
        {newest?.patient ? <InitialsAvatar name={newest.patient.fullName} className={styles.avatar} />
          : <span className={styles.avatar}><MessageCircle size={19} aria-hidden="true" /></span>}
        <div><h2>{actor.role === 'PATIENT' ? 'Viva Derma Care Team' : newest?.patient?.fullName ?? 'Private Conversation'}</h2>
          {newest?.patient?.eligible && <span className={styles.verified}><ShieldCheck size={14} aria-hidden="true" /> Verified patient</span>}
        </div>
      </div>
      {newest?.patient && <Link className={styles.profileLink} to={`/admin/patients/${newest.patient.id}`}>View Patient Profile</Link>}
    </header>
    <MessagingNotice />
    {thread.isPending && <p role="status">Loading conversation…</p>}
    {thread.isError && <p role="alert">{authErrorMessage(thread.error, 'Could not load the conversation.')} <button className={actions.secondary} type="button" onClick={() => void thread.refetch()}>Try again</button></p>}
    {newest && <>
      <div className={styles.messageList} tabIndex={0} aria-label="Message history" ref={viewport} onScroll={(event) => {
        const panel = event.currentTarget
        const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24
        follow.current = atBottom
        readingAnchor.current = atBottom ? undefined : visibleAnchor(panel)
        setBelow(!atBottom)
        if (atBottom) setNewBelow(false)
      }}>
        {thread.hasNextPage && <button className={actions.secondary} type="button" disabled={thread.isFetching} onClick={() => {
          if (!viewport.current || thread.isFetching) return
          prepend.current = visibleAnchor(viewport.current)
          follow.current = false
          void thread.fetchNextPage()
        }}>{thread.isFetchingNextPage ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
        {!items.length && <p>No messages yet. Start with a text message.</p>}
        <ul>{items.map((message, index) => {
          const created = new Date(message.createdAt)
          const day = dayFormat.format(created)
          const previousDay = index > 0 ? dayFormat.format(new Date(items[index - 1].createdAt)) : undefined
          const previous = items[index - 1]
          const grouped = day === previousDay && message.senderRole === previous?.senderRole && message.own === previous.own
          return <Fragment key={message.id}>
            {day !== previousDay && <li className={styles.day}><time dateTime={message.createdAt}>{day}</time></li>}
            <li data-message-id={message.id} data-grouped={grouped} className={`${styles.bubble} ${message.senderRole === actor.role ? styles.outgoing : styles.incoming}`}>
              {!grouped && <strong className={styles.sender}>{message.own ? 'You' : message.senderRole === 'ADMIN' ? 'Care Team' : newest.patient?.fullName ?? 'Patient'}</strong>}
              <p>{message.content}</p>
              <div className={styles.meta}>
                <time dateTime={message.createdAt} data-read-marker={message.senderRole !== actor.role ? message.id : undefined}>{timeFormat.format(created)}</time>
                {message.own && <small>{message.readAt ? <><Check size={13} aria-hidden="true" /> Read</> : 'Sent'}</small>}
              </div>
            </li>
          </Fragment>
        })}</ul>
      </div>
      {(below || newBelow) && <div className={styles.readActions}>
        <button className={actions.secondary} type="button" onClick={() => { jumpToLatest(); viewport.current?.focus({ preventScroll: true }) }}>
          <ArrowDown size={15} aria-hidden="true" /> {newBelow ? 'New messages' : 'Scroll to bottom'}
        </button>
      </div>}
      {read.error && <p role="alert">{authErrorMessage(read.error, 'Could not update read status.')} <button
        className={actions.secondary} type="button" onClick={() => resetRead()}>Retry read status</button></p>}
      {assistant && actor.role === 'ADMIN' && <Suspense fallback={null}>
        <ClinicalScribe scope={{ context: 'message', id }} labels={['Message']}
          disabled={send.isPending || !!draft} apply={fields => editDraft(fields.Message)} />
      </Suspense>}
      <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <label className={styles.visuallyHidden} htmlFor="private-message">Message</label>
        <div className={styles.composerRow}>
        <textarea ref={draftInput} id="private-message" rows={1} required maxLength={4000} disabled={send.isPending} placeholder="Write a message…"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing &&
                window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
              event.preventDefault()
              if (!event.repeat) void submit()
            }
          }}
          value={draft} onSelect={(event) => setSelection({ start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd })} onChange={(event) => editDraft(event.target.value)} />
          {(!communications || assistant) && actor.role === 'ADMIN' && <Suspense fallback={null}>
            <VoiceComposer key={actor.id + id} userId={actor.id} conversation={id} draft={draft} changeDraft={editDraft} disabled={send.isPending}
              focusDraft={() => draftInput.current?.focus({ preventScroll: true })} />
            <WritingAssistant compactLabel="Message" scope={{ context: 'message', id }} value={draft} change={editDraft}
              maxLength={4000} selection={selection} disabled={send.isPending} />
          </Suspense>}
          <button className={`${panels.roundIcon} ${styles.send}`} data-composer-idle type="submit" disabled={!draft.trim() || send.isPending}
            title={send.isError ? 'Retry message' : 'Send message'} aria-label={send.isPending ? 'Sending message' : send.isError ? 'Retry message' : 'Send message'}>
            <Send size={18} aria-hidden="true" />
          </button>
        </div>
        {send.error && <p role="alert">{authErrorMessage(send.error, 'Message could not be sent. You can retry it.')}</p>}
      </form>
    </>}
  </section>
}
