import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Camera, CheckCircle2, Plus, Trash2, UploadCloud } from 'lucide-react'
import { useModalDialog } from '../../hooks/useModalDialog'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clinicalDate } from '../../components/ClinicalRecordContent'
import { PatientPhotoGallery } from '../../components/PatientPhotoGallery'
import { authErrorMessage } from '../../services/api/auth'
import { getAdminPhotos, publishPatientPhoto, uploadPatientPhoto } from '../../services/api/photos'
import { photoAngles, photoTypes, type PatientPhoto, type PhotoAngle, type PhotoType } from '../../types/photos'
import { LocalPhotoPreview as LocalPreview, maxBatch, maxSize, supportedTypes } from '../../components/LocalPhotoPreview'
import { AdminPhotoSubmissions } from './PhotoSubmissions'
import { PhotoCamera } from '../../components/PhotoCamera'
import { AdminFeedback, useAdminUpdate } from './AdminUi'
import history from '../../components/VisitHistory.module.scss'
import actions from './AdminWorkspace.module.scss'
import styles from '../../components/PatientPhotos.module.scss'

type PendingPhoto = { id: string; file: File }

function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((value) => String(value).padStart(2, '0')).join('-')
}

function PublishConfirmation({ photo, close, confirm }: { photo: PatientPhoto; close: () => void; confirm: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, cancel)
  const title = useId()
  const description = useId()
  return <dialog ref={dialog} className={`${styles.dialog} ${styles.confirmDialog}`} aria-labelledby={title} aria-describedby={description}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header className={styles.dialogHeader}><h2 id={title}>Publish Photo?</h2></header>
    <p className={styles.confirmDetails}>{photoTypes[photo.type]} · {photoAngles[photo.angle]} · {clinicalDate(photo.photoDate)}</p>
    <p id={description}>Once published, this photo will be visible in this client’s portal when their account meets the clinic’s identity verification requirements.</p>
    <div className={history.formActions}>
      <button ref={cancel} className={actions.secondary} type="button" onClick={close}>Cancel</button>
      <button className={actions.primary} type="button" onClick={confirm}>Publish Photo</button>
    </div>
  </dialog>
}

export function AdminPatientPhotos({ patientId }: { patientId: string }) {
  const [showUpload, setShowUpload] = useState(false)
  const [showCamera, setShowCamera] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [confirmation, setConfirmation] = useState<PatientPhoto>()
  const picker = useRef<HTMLInputElement>(null)
  const uploadHeading = useRef<HTMLHeadingElement>(null)
  const pageHeading = useRef<HTMLHeadingElement>(null)
  const dragDepth = useRef(0)
  const [selected, setSelected] = useState<PendingPhoto[]>([])
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const [progress, setProgress] = useState<{ current: number; total: number; percent: number }>()
  const uploading = useRef(false)
  const serial = useRef(0)
  const client = useQueryClient()
  const key = ['admin', 'patient', patientId, 'photos']
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => getAdminPhotos(patientId, signal) })
  const publication = useAdminUpdate((id: string) => publishPatientPhoto(patientId, id))

  useEffect(() => {
    if (showUpload && !showCamera) uploadHeading.current?.focus()
  }, [showUpload, showCamera])

  function openUpload() {
    setFeedback(undefined)
    setShowUpload(true)
  }

  function closeUpload() {
    setShowUpload(false)
    setShowCamera(false)
    setSelected([])
    setDragging(false)
    dragDepth.current = 0
    pageHeading.current?.focus()
  }

  function selectFiles(incoming: File[]) {
    if (uploading.current || !incoming.length) return
    const accepted = incoming.filter((file) => supportedTypes.includes(file.type) && file.size <= maxSize)
    const available = maxBatch - selected.length
    setSelected([...selected, ...accepted.slice(0, available).map((file) => ({ file, id: String(++serial.current) }))])
    setFeedback(accepted.length !== incoming.length || accepted.length > available
      ? { error: true, text: 'Choose up to 8 JPEG, PNG, or WebP photos per batch, each no larger than 8 MB.' }
      : undefined)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected.length || uploading.current) return

    const form = new FormData(event.currentTarget)
    const uploaded = new Set<string>()
    const errors: string[] = []
    uploading.current = true
    setFeedback(undefined)
    try {
      for (const [index, item] of selected.entries()) {
        const field = (name: string) => String(form.get(`${name}-${item.id}`) ?? '')
        setProgress({ current: index + 1, total: selected.length, percent: 0 })
        try {
          await uploadPatientPhoto(patientId, item.file, {
            photoDate: field('date'), type: field('type') as PhotoType, angle: field('angle') as PhotoAngle,
            description: field('description'), visitRecordId: field('visit') || undefined,
          }, (percent) => setProgress({ current: index + 1, total: selected.length, percent }))
          uploaded.add(item.id)
        } catch (error) {
          errors.push(`Photo ${index + 1}: ${authErrorMessage(error, 'Upload failed. Please try again.')}`)
        }
      }
      setSelected((items) => items.filter(({ id }) => !uploaded.has(id)))
      if (uploaded.size) await client.invalidateQueries({ queryKey: key })
      const summary = uploaded.size ? `${uploaded.size} ${uploaded.size === 1 ? 'photo' : 'photos'} saved as drafts.` : ''
      setFeedback({ error: Boolean(errors.length), text: [summary, ...errors].filter(Boolean).join(' ') })
      if (!errors.length) closeUpload()
    } finally {
      uploading.current = false
      setProgress(undefined)
    }
  }

  return <div className={history.stack}>
    <header className={history.header}>
      <div><h2 ref={pageHeading} tabIndex={-1}>Before / After</h2>
        <p>Confirm documented photo consent before taking or uploading photos. Share selected images only on this client’s private timeline.</p></div>
      <div className={history.visitActions}>
        <button type="button" className={actions.primary} onClick={openUpload} disabled={!query.data || showUpload}>
          <Plus size={18} aria-hidden="true" /> Upload Photos
        </button>
        <button type="button" className={actions.secondary} onClick={() => setShowCamera(true)}
          disabled={!query.data || Boolean(progress) || selected.length >= maxBatch}>
          <Camera size={18} aria-hidden="true" /> Take Photo
        </button>
      </div>
    </header>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? styles.error : styles.success}>
      {!feedback.error && <CheckCircle2 size={18} aria-hidden="true" />}{feedback.text}</p>}
    {query.data && <>
      {showUpload && <form className={history.visitForm} onSubmit={submit} aria-busy={Boolean(progress)}>
        <fieldset className={history.formCard} disabled={Boolean(progress)} aria-label="Upload client photos">
          <h3 ref={uploadHeading} tabIndex={-1} className={history.formHeading}>Upload Client Photos</h3>
          <div className={styles.dropzone} data-dragging={dragging}
            onDragEnter={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              event.preventDefault()
              if (!uploading.current) { dragDepth.current += 1; setDragging(true) }
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              event.preventDefault()
              event.dataTransfer.dropEffect = uploading.current ? 'none' : 'copy'
            }}
            onDragLeave={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              dragDepth.current = Math.max(0, dragDepth.current - 1)
              if (!dragDepth.current) setDragging(false)
            }}
            onDrop={(event) => {
              event.preventDefault()
              dragDepth.current = 0
              setDragging(false)
              selectFiles(Array.from(event.dataTransfer.files))
            }}>
            <span className={history.icon}><UploadCloud size={22} aria-hidden="true" /></span>
            <strong>Drag and drop photos here</strong>
            <p className={history.muted}>JPEG, PNG, or WebP · Up to 8 photos, 8 MB each</p>
            <input ref={picker} type="file" multiple accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => {
              selectFiles(Array.from(event.currentTarget.files ?? []))
              event.currentTarget.value = ''
            }} />
            <button className={actions.secondary} type="button" disabled={selected.length >= maxBatch}
              onClick={() => picker.current?.click()}>Choose Photos</button>
          </div>
          {selected.length > 0 && <p className={history.muted} aria-live="polite">
            {selected.length} of {maxBatch} selected. Photos are saved as private drafts.
          </p>}
          <div className={styles.uploadGrid}>
            {selected.map(({ id, file }, index) => <section className={styles.uploadCard} key={id} aria-label={`Photo ${index + 1}`}>
              <LocalPreview file={file} />
              <h4>{file.name}</h4>
              <div className={history.shortFields}>
                <label>Photo date<input type="date" name={`date-${id}`} defaultValue={today()} required /></label>
                <label>Type<select name={`type-${id}`} defaultValue="PROGRESS">
                  {Object.entries(photoTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select></label>
                <label>Angle<select name={`angle-${id}`} defaultValue="FRONT">
                  {Object.entries(photoAngles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select></label>
                <label>Associated visit<select name={`visit-${id}`} defaultValue="">
                  <option value="">No associated visit</option>
                  {query.data.visits.map((visit) => <option key={visit.id} value={visit.id}>{clinicalDate(visit.visitDate)} · {visit.status === 'DRAFT' ? 'Draft' : 'Published'}</option>)}
                </select></label>
              </div>
              <label>Client-facing description<textarea rows={3} name={`description-${id}`} maxLength={1000} /></label>
              <div><button className={actions.secondary} type="button" aria-label={`Remove photo ${index + 1}`}
                onClick={() => setSelected((items) => items.filter((item) => item.id !== id))}>
                <Trash2 size={16} aria-hidden="true" /> Remove Photo
              </button></div>
            </section>)}
          </div>
        </fieldset>
        {progress && <div className={styles.progress} role="status">
          {progress.percent === 100 ? 'Processing' : 'Uploading'} photo {progress.current} of {progress.total} · {progress.percent}%
          <progress aria-label="Photo upload progress" value={progress.percent} max={100} />
        </div>}
        <div className={history.formActions}>
          <button className={actions.secondary} type="button" disabled={Boolean(progress)} onClick={closeUpload}>Cancel</button>
          <button className={actions.primary} type="submit" disabled={!selected.length || Boolean(progress)}>Save Photo Drafts</button>
        </div>
      </form>}
      {publication.isPending && <p role="status">Publishing photo…</p>}
      {publication.isError && <p className={styles.error} role="alert">{authErrorMessage(publication.error, 'Could not publish this photo.')}</p>}
      {publication.isSuccess && <p className={styles.success} role="status"><CheckCircle2 size={18} aria-hidden="true" /> Photo published.</p>}
      <AdminPhotoSubmissions patientId={patientId} />
      <PatientPhotoGallery photos={query.data.items} patientId={patientId} publish={setConfirmation} publishing={publication.isPending}
        onUpload={showUpload ? undefined : openUpload} />
      {showCamera && <PhotoCamera remaining={maxBatch - selected.length} maxSize={maxSize}
        accept={(file) => {
          selectFiles([file])
          setShowUpload(true)
        }}
        close={() => setShowCamera(false)}
        upload={() => {
          setShowCamera(false)
          openUpload()
        }} />}
      {confirmation && <PublishConfirmation photo={confirmation} close={() => setConfirmation(undefined)} confirm={() => {
        setConfirmation(undefined)
        publication.mutate(confirmation.id, { onSuccess: () => pageHeading.current?.focus() })
      }} />}
    </>}
  </div>
}
