import { useId, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { clinicalDate } from './ClinicalRecordContent'
import { useModalDialog } from '../hooks/useModalDialog'
import { photoSubmissionUrl } from '../services/api/photos'
import { photoAngles, submissionStatuses, type PhotoSubmission } from '../types/photos'
import actions from '../pages/admin/AdminWorkspace.module.scss'
import history from './VisitHistory.module.scss'
import styles from './PatientPhotos.module.scss'

export function ConfirmPhotoAction({ title, message, label, cancel, confirm }: {
  title: string; message: string; label: string; cancel: () => void; confirm: () => void
}) {
  const cancelButton = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, cancelButton)
  const heading = useId()
  const description = useId()
  return <dialog ref={dialog} className={`${styles.dialog} ${styles.confirmDialog}`} aria-labelledby={heading} aria-describedby={description}
    onCancel={(event) => { event.preventDefault(); cancel() }}>
    <header className={styles.dialogHeader}><h2 id={heading}>{title}</h2></header>
    <p id={description}>{message}</p>
    <div className={history.formActions}>
      <button ref={cancelButton} className={actions.secondary} type="button" onClick={cancel}>Cancel</button>
      <button className={actions.primary} type="button" onClick={confirm}>{label}</button>
    </div>
  </dialog>
}

function SubmissionImage({ photo, patientId, eager }: { photo: PhotoSubmission; patientId?: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false)
  return failed ? <p role="status">Photo could not be loaded.</p> : <img
    src={photoSubmissionUrl(photo.id, patientId)} crossOrigin="use-credentials" referrerPolicy="no-referrer"
    loading={eager ? 'eager' : 'lazy'} alt={`Submitted skin progress photo · ${photoAngles[photo.angle]}`}
    onError={() => setFailed(true)} />
}

function SubmissionPreview({ photo, patientId, close }: { photo: PhotoSubmission; patientId?: string; close: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, closeButton)
  const title = useId()
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header className={styles.dialogHeader}><h2 id={title}>Submitted Photo</h2>
      <button ref={closeButton} className={`${actions.secondary} ${styles.iconButton}`} type="button" aria-label="Close preview" onClick={close}>
        <X size={20} aria-hidden="true" />
      </button>
    </header>
    <div className={styles.comparisonImage}><SubmissionImage photo={photo} patientId={patientId} eager /></div>
  </dialog>
}

export function PhotoSubmissionCards({ items, patientId, controls }: {
  items: PhotoSubmission[]; patientId?: string; controls?: (photo: PhotoSubmission) => ReactNode
}) {
  const [previewId, setPreviewId] = useState<string>()
  const preview = items.find(({ id }) => id === previewId)
  return <>
    <ul className={styles.grid} aria-label={patientId ? 'Patient submitted photos' : 'Submission history'}>
      {items.map((photo) => <li className={styles.tile} key={photo.id}>
        <button className={styles.imageButton} type="button" aria-label={`Open submitted photo · ${photoAngles[photo.angle]} · ${clinicalDate(photo.createdAt)}`}
          onClick={() => setPreviewId(photo.id)}>
          <SubmissionImage photo={photo} patientId={patientId} />
        </button>
        <div className={styles.cardContent}>
          <div className={styles.badges}>
            <span data-label={photo.status} className={styles.badge}>{submissionStatuses[photo.status]}</span>
          </div>
          <h3><time dateTime={photo.createdAt}>{clinicalDate(photo.createdAt)}</time></h3>
          <p className={history.muted}>{photoAngles[photo.angle]}</p>
          {photo.comments && <p className={styles.description}>{photo.comments}</p>}
          {controls && <div className={styles.cardActions}>{controls(photo)}</div>}
        </div>
      </li>)}
    </ul>
    {preview && <SubmissionPreview photo={preview} patientId={patientId} close={() => setPreviewId(undefined)} />}
  </>
}
