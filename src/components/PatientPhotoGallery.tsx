import { useId, useRef, useState } from 'react'
import { CalendarDays, Images, ScanLine, SlidersHorizontal, X } from 'lucide-react'
import { useModalDialog } from '../hooks/useModalDialog'
import { privatePhotoUrl } from '../services/api/photos'
import { photoAngles, photoTypes, type PatientPhoto, type PhotoAngle } from '../types/photos'
import { clinicalDate } from './ClinicalRecordContent'
import actions from '../pages/admin/AdminWorkspace.module.scss'
import history from './VisitHistory.module.scss'
import styles from './PatientPhotos.module.scss'

function photoLabel(photo: PatientPhoto) {
  return `${photoTypes[photo.type]} · ${photoAngles[photo.angle]} · ${clinicalDate(photo.photoDate)}`
}

function PhotoImage({ photo, patientId, large = false }: { photo: PatientPhoto; patientId?: string; large?: boolean }) {
  const [failed, setFailed] = useState(false)
  return failed ? <p role="status">Photo could not be loaded.</p> : (
    <img src={privatePhotoUrl(photo.id, patientId)} loading={large ? 'eager' : 'lazy'}
      crossOrigin="use-credentials" referrerPolicy="no-referrer" alt={photoLabel(photo)} onError={() => setFailed(true)} />
  )
}

function chronological(a: PatientPhoto, b: PatientPhoto) {
  return a.photoDate.localeCompare(b.photoDate) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

function comparisonOrder(photos: PatientPhoto[]) {
  const before = photos.find(({ type }) => type === 'BEFORE')
  const after = photos.find(({ type }) => type === 'AFTER')
  return before && after ? [before, after] : [...photos].sort(chronological)
}

function PhotoMetadata({ photo }: { photo: PatientPhoto }) {
  return <dl className={styles.metadata}>
    <div><dt>Date</dt><dd><time dateTime={photo.photoDate}>{clinicalDate(photo.photoDate)}</time></dd></div>
    <div><dt>Angle</dt><dd>{photoAngles[photo.angle]}</dd></div>
  </dl>
}

function PhotoDialog({ photos, patientId, close }: { photos: PatientPhoto[]; patientId?: string; close: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, closeButton)
  const title = useId()

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={title} onCancel={(event) => { event.preventDefault(); close() }}>
    <header className={styles.dialogHeader}>
      <h2 id={title}>{photos.length === 2 ? 'Compare Photos' : 'Photo Preview'}</h2>
      <button ref={closeButton} className={`${actions.secondary} ${styles.iconButton}`} type="button" onClick={close} aria-label="Close preview">
        <X size={20} aria-hidden="true" />
      </button>
    </header>
    <div className={photos.length === 2 ? styles.comparison : styles.single}>
      {comparisonOrder(photos).map((photo) => <figure key={photo.id}>
        <h3>{photoTypes[photo.type]}</h3>
        <div className={styles.comparisonImage}><PhotoImage photo={photo} patientId={patientId} large /></div>
        <figcaption>
          <PhotoMetadata photo={photo} />
          {photo.description && <p className={styles.description}>{photo.description}</p>}
        </figcaption>
      </figure>)}
    </div>
  </dialog>
}

export function PatientPhotoGallery({ photos, patientId, publish, publishing, initialPhoto, onUpload }: {
  photos: PatientPhoto[]
  patientId?: string
  publish?: (photo: PatientPhoto) => void
  publishing?: boolean
  initialPhoto?: PatientPhoto
  onUpload?: () => void
}) {
  const [angle, setAngle] = useState<PhotoAngle | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [preview, setPreview] = useState<string[]>(initialPhoto ? [initialPhoto.id] : [])
  const choices = photos.filter(({ id }) => selected.includes(id))
  const openPhotos = preview.flatMap((id) => photos.find((photo) => photo.id === id) ?? [])
  const filtered = photos.filter((photo) => {
    const date = photo.photoDate.slice(0, 10)
    return (!angle || photo.angle === angle) && (!from || date >= from) && (!to || date <= to)
  }).sort((a, b) => chronological(b, a))

  function togglePhoto(id: string) {
    setSelected((current) => {
      const eligible = current.filter((item) => photos.some((photo) => photo.id === item))
      return eligible.includes(id) ? eligible.filter((item) => item !== id) : eligible.length < 2 ? [...eligible, id] : eligible
    })
  }

  if (!photos.length) return <div className={history.empty}>
    <span className={history.icon}><Images size={23} aria-hidden="true" /></span>
    <h3>{patientId ? 'No patient photos yet' : 'Your timeline is empty'}</h3>
    <p>{patientId ? 'Upload photos to start a private record of this patient’s skin progress.'
      : 'Photos your clinic publishes for you will appear here. Select any two to compare your progress.'}</p>
    {onUpload && <button className={actions.secondary} type="button" onClick={onUpload}>Upload First Photos</button>}
  </div>

  return <div className={history.stack}>
    <section className={`${history.formCard} ${history.visitForm}`} aria-label="Photo filters">
      <h3 className={history.formHeading}><SlidersHorizontal size={18} aria-hidden="true" />Filter Photos</h3>
      <div className={styles.filters}>
        <label>Angle<select value={angle} onChange={(event) => setAngle(event.target.value as PhotoAngle | '')}>
          <option value="">All angles</option>
          {Object.entries(photoAngles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>From date<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To date<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
        <button className={actions.secondary} type="button" disabled={!angle && !from && !to}
          onClick={() => { setAngle(''); setFrom(''); setTo('') }}>Reset Filters</button>
      </div>
    </section>
    <div className={styles.compareBar}>
      <div><strong aria-live="polite">{choices.length} of 2 photos selected</strong>
        <p className={history.muted}>Choose two photos to view them together.</p></div>
      <div className={history.visitActions}>
        {choices.length > 0 && <button className={actions.secondary} type="button" onClick={() => setSelected([])}>Clear Selection</button>}
        <button className={actions.primary} type="button" disabled={choices.length !== 2}
          onClick={() => setPreview(choices.map(({ id }) => id))}>Compare Photos</button>
      </div>
    </div>
    {filtered.length === 0 && <div className={history.empty}><h3>No matching photos</h3><p>Try a different angle or date range.</p></div>}
    <ol className={styles.grid} aria-label="Skin progress photos, newest first">
      {filtered.map((photo) => {
        const chosen = choices.some(({ id }) => id === photo.id)
        return <li key={photo.id} className={styles.tile} data-selected={chosen}>
          <button className={styles.imageButton} type="button" onClick={() => setPreview([photo.id])} aria-label={`Open photo: ${photoLabel(photo)}`}>
            <PhotoImage photo={photo} patientId={patientId} />
          </button>
          <div className={styles.cardContent}>
            <div className={styles.badges}>
              <span className={styles.badge} data-label={photo.type}>{photoTypes[photo.type]}</span>
              {patientId && <span className={styles.badge} data-label={photo.source}>{photo.source === 'PATIENT' ? 'Patient Submitted' : 'Clinic Photo'}</span>}
              {patientId && <span className={styles.badge} data-label={photo.status}>{photo.status === 'DRAFT' ? 'Draft' : 'Published'}</span>}
            </div>
            <h3><CalendarDays size={16} aria-hidden="true" /><time dateTime={photo.photoDate}>{clinicalDate(photo.photoDate)}</time></h3>
            <p className={styles.angle}><ScanLine size={16} aria-hidden="true" />{photoAngles[photo.angle]}</p>
            {photo.visitDate && <p className={history.muted}>Visit <time dateTime={photo.visitDate}>{clinicalDate(photo.visitDate)}</time></p>}
            {photo.description && <p className={styles.description}>{photo.description}</p>}
            <div className={styles.cardActions}>
              <label className={styles.compareField}>
                <input type="checkbox" checked={chosen} disabled={choices.length >= 2 && !chosen}
                  aria-label={`Select for comparison: ${photoLabel(photo)}`} onChange={() => togglePhoto(photo.id)} />
                Select for comparison
              </label>
              {publish && photo.status === 'DRAFT' && <button className={actions.secondary} type="button" disabled={publishing}
                onClick={() => publish(photo)}>Publish Photo</button>}
            </div>
          </div>
        </li>
      })}
    </ol>
    {openPhotos.length > 0 && <PhotoDialog photos={openPhotos} patientId={patientId} close={() => setPreview([])} />}
  </div>
}
