import { isAxiosError } from 'axios'
import { Link } from 'react-router'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, Upload } from 'lucide-react'
import { LocalPhotoPreview, maxBatch, maxSize, supportedTypes } from '../../components/LocalPhotoPreview'
import { PhotoCamera } from '../../components/PhotoCamera'
import { ConfirmPhotoAction, PhotoSubmissionCards } from '../../components/PhotoSubmissionCards'
import { authErrorMessage } from '../../services/api/auth'
import { getPhotoSubmissions, sendPhotoSubmission } from '../../services/api/photos'
import { photoAngles, type PhotoAngle } from '../../types/photos'
import type { ApiErrorResponse } from '../../types/api'
import actions from '../admin/AdminWorkspace.module.scss'
import history from '../../components/VisitHistory.module.scss'
import styles from '../../components/PatientPhotos.module.scss'

type Entry = { id: string; file: File; angle: PhotoAngle; comments: string }

export function PatientPhotoSubmissions({ userId }: { userId: string }) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [camera, setCamera] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const active = useRef<AbortController | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const client = useQueryClient()
  const key = ['account', userId, 'photo-submissions']
  const query = useQuery({
    queryKey: key, queryFn: ({ signal }) => getPhotoSubmissions(signal), refetchOnMount: 'always',
    refetchInterval: ({ state }) => state.status === 'success' ? 15_000 : false, retry: false,
  })
  const permitted = query.isSuccess
  const accessError = isAxiosError<ApiErrorResponse>(query.error) ? query.error.response?.data?.error?.code : undefined
  const needsEmail = accessError === 'EMAIL_VERIFICATION_REQUIRED'
  const needsIdentity = accessError === 'IDENTITY_VERIFICATION_REQUIRED'

  useEffect(() => () => active.current?.abort(), [])

  function add(files: File[]) {
    if (!files.length) return
    const accepted = files.filter((file) => supportedTypes.includes(file.type) && file.size <= maxSize)
    setEntries((current) => [...current, ...accepted.slice(0, maxBatch - current.length).map((file): Entry => ({
      file, id: crypto.randomUUID(), angle: 'FRONT', comments: '',
    }))])
    setError(accepted.length !== files.length || accepted.length > maxBatch - entries.length
      ? 'Choose up to 8 JPEG, PNG, or WebP photos, each no larger than 8 MB.'
      : '')
    setNotice('')
  }

  function edit(id: string, changes: Partial<Pick<Entry, 'angle' | 'comments'>>) {
    setEntries((current) => current.map((entry) => entry.id === id ? { ...entry, ...changes } : entry))
  }

  async function send() {
    if (active.current || !entries.length || !permitted) return
    const request = new AbortController()
    active.current = request
    setConfirm(false)
    setSending(true)
    setNotice('')
    setError('')
    let sent = 0
    let duplicates = 0
    const failures: string[] = []
    try {
      for (const [index, entry] of entries.entries()) {
        if (request.signal.aborted) break
        try {
          const result = await sendPhotoSubmission(entry.file, entry.angle, entry.comments, request.signal)
          if (result.duplicate) duplicates += 1
          else sent += 1
          setEntries((current) => current.filter((item) => item.id !== entry.id))
        } catch (failure) {
          if (!request.signal.aborted) failures.push(`Photo ${index + 1}: ${authErrorMessage(failure, 'Could not send this photo.')}`)
        }
      }
      if (sent || duplicates) await client.invalidateQueries({ queryKey: key })
      if (request.signal.aborted) return
      const messages = [
        sent ? `${sent} ${sent === 1 ? 'photo sent' : 'photos sent'} to the clinic.` : '',
        duplicates ? `${duplicates} ${duplicates === 1 ? 'photo was' : 'photos were'} already submitted.` : '',
      ]
      setNotice(messages.filter(Boolean).join(' '))
      setError(failures.join(' '))
      heading.current?.focus({ preventScroll: true })
    } finally {
      active.current = null
      if (!request.signal.aborted) setSending(false)
    }
  }

  return <section className={history.formCard} aria-labelledby="submit-photo-heading">
    <div className={history.header}>
      <div><h2 ref={heading} tabIndex={-1} id="submit-photo-heading">Submit Skin Progress</h2>
        <p>Send photos privately to your clinic for review.</p></div>
      <div className={history.visitActions}>
        <button className={actions.secondary} type="button" disabled={!permitted || sending || entries.length >= maxBatch}
          onClick={() => setCamera(true)}><Camera size={17} aria-hidden="true" /> Take Photo</button>
        <button className={actions.secondary} type="button" disabled={!permitted || sending || entries.length >= maxBatch}
          onClick={() => picker.current?.click()}><Upload size={17} aria-hidden="true" /> Upload Photos</button>
      </div>
    </div>
    {query.isPending && <p role="status">Checking photo submission access…</p>}
    {query.isError && <div role="alert" className={history.stack}>
      <p className={styles.error}>{needsEmail
        ? 'Verify your email in Account Security before sending photos.'
        : needsIdentity
          ? 'The clinic must link your client profile and confirm your identity before you can send photos.'
          : 'Photo submissions are temporarily unavailable. Try again in a moment.'}</p>
      {(needsEmail || needsIdentity)
        ? <Link className={actions.secondary} to="/account/security">Open Account Security</Link>
        : <button className={actions.secondary} type="button" onClick={() => void query.refetch()}>Try again</button>}
    </div>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.success} role="status"><CheckCircle2 size={18} aria-hidden="true" /> {notice}</p>}
    {permitted && <>
      <input ref={picker} type="file" hidden multiple accept={supportedTypes.join(',')} onChange={(event) => {
        add(Array.from(event.currentTarget.files ?? []))
        event.currentTarget.value = ''
      }} />
      <p className={history.muted}>JPEG, PNG, or WebP · Up to 8 photos per batch, 8 MB each</p>
      <form className={history.visitForm} aria-busy={sending} onSubmit={(event) => {
        event.preventDefault()
        if (entries.length) setConfirm(true)
      }}>
        <fieldset disabled={sending} className={styles.submissionFields} aria-label="Photos to send">
          <div className={styles.uploadGrid}>
            {entries.map((entry, index) => <section key={entry.id} className={styles.uploadCard} aria-label={`Photo ${index + 1}`}>
              <LocalPhotoPreview file={entry.file} />
              <h4>{entry.file.name}</h4>
              <label>Angle<select value={entry.angle} onChange={(event) => edit(entry.id, { angle: event.target.value as PhotoAngle })}>
                {Object.entries(photoAngles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>Comments (optional)<textarea rows={3} maxLength={1000} value={entry.comments}
                onChange={(event) => edit(entry.id, { comments: event.target.value })} /></label>
              <div><button type="button" className={actions.secondary} aria-label={`Remove photo ${index + 1}`}
                onClick={() => setEntries((current) => current.filter(({ id }) => id !== entry.id))}>Remove Photo</button></div>
            </section>)}
          </div>
          <div className={history.formActions}>
            <button type="submit" className={actions.primary} disabled={!entries.length}>{sending ? 'Sending…' : 'Send to Clinic'}</button>
          </div>
        </fieldset>
      </form>
      {!entries.length && <p className={history.muted}>Use only your own photos. Sending them is optional and permits private review and storage, never public sharing.</p>}
      <h3>Submission History</h3>
      {query.data.length === 0 ? <p className={history.muted}>Sent photos and their review status will appear here.</p>
        : <PhotoSubmissionCards items={query.data} />}
      {camera && <PhotoCamera remaining={maxBatch - entries.length} maxSize={maxSize} accept={(file) => add([file])}
        close={() => setCamera(false)} upload={() => {
          setCamera(false)
          picker.current?.click()
        }} />}
      {confirm && <ConfirmPhotoAction title="Send Photos to the Clinic?"
        message={`Send ${entries.length} ${entries.length === 1 ? 'photo' : 'photos'} for private storage and review by authorized staff. Send only photos of yourself. You agree that staff may add them to your private timeline. No public use.`}
        label="Send to Clinic" cancel={() => setConfirm(false)} confirm={() => void send()} />}
    </>}
  </section>
}
