import { useEffect, useId, useRef, useState } from 'react'
import { Camera, SwitchCamera } from 'lucide-react'
import { useModalDialog } from '../hooks/useModalDialog'
import history from './VisitHistory.module.scss'
import photos from './PatientPhotos.module.scss'
import actions from '../pages/admin/AdminWorkspace.module.scss'
import styles from './PhotoCamera.module.scss'

type CameraChoice = { facingMode: { ideal: 'environment' } | { exact: 'user' | 'environment' } } | { deviceId: { exact: string } }
type Capture = { file: File; preview: string }

const preferredCamera: CameraChoice = { facingMode: { ideal: 'environment' } }

function cameraError(error: unknown) {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Allow camera access in your browser settings, then try again, or upload a photo.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'This camera is unavailable. Try another camera or upload a photo.'
    case 'NotReadableError':
      return 'The camera could not start. Close any other app using it and try again, or upload a photo.'
    default:
      return 'The camera could not start. Try again or upload a photo.'
  }
}

export function PhotoCamera({ remaining, maxSize, accept, close, upload }: {
  remaining: number
  maxSize: number
  accept: (file: File) => void
  close: () => void
  upload: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const dialog = useModalDialog(true, cancel)
  const title = useId()
  const activeStream = useRef<MediaStream | null>(null)
  const activeCapture = useRef(false)
  const reviewControl = useRef<HTMLButtonElement>(null)
  const captureControl = useRef<HTMLButtonElement>(null)
  const photoCount = useRef(0)
  const [choice, setChoice] = useState<CameraChoice>(preferredCamera)
  const [attempt, setAttempt] = useState(0)
  const [alternate, setAlternate] = useState<CameraChoice>()
  const [starting, setStarting] = useState(true)
  const [ready, setReady] = useState(false)
  const [cameraFailure, setCameraFailure] = useState('')
  const [captureFailure, setCaptureFailure] = useState('')
  const [capturing, setCapturing] = useState(false)
  const [capture, setCapture] = useState<Capture>()
  const [added, setAdded] = useState(0)

  useEffect(() => {
    if (!capture) return
    reviewControl.current?.focus()
    return () => URL.revokeObjectURL(capture.preview)
  }, [capture])

  useEffect(() => {
    let closed = false
    let stream: MediaStream | undefined
    const element = video.current
    const devices = navigator.mediaDevices

    function stop() {
      closed = true
      if (activeStream.current === stream) activeStream.current = null
      stream?.getTracks().forEach((track) => track.stop())
      if (element) element.srcObject = null
    }

    async function start() {
      try {
        if (!devices?.getUserMedia || !element) {
          setCameraFailure('Camera access is unavailable here. Use a supported browser over HTTPS or upload a photo.')
          return
        }
        stream = await devices.getUserMedia({ audio: false, video: { width: { ideal: 4096 }, height: { ideal: 3072 }, ...choice } })
        if (closed) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        activeStream.current = stream
        element.srcObject = stream
        const track = stream.getVideoTracks()[0]
        if (!track) throw new DOMException('Camera returned no video track', 'NotFoundError')
        track.addEventListener('ended', () => {
          if (closed) return
          setReady(false)
          setCameraFailure('The camera stopped. Try again or upload a photo.')
        }, { once: true })
        await element.play()
        const inputs = await devices.enumerateDevices().catch(() => [])
        if (closed) return
        const settings = track.getSettings()
        if (inputs.filter(({ kind }) => kind === 'videoinput').length > 1 && settings.facingMode === 'environment') {
          setAlternate({ facingMode: { exact: 'user' } })
        } else if (inputs.filter(({ kind }) => kind === 'videoinput').length > 1 && settings.facingMode === 'user') {
          setAlternate({ facingMode: { exact: 'environment' } })
        } else {
          const other = inputs.find(({ kind, deviceId }) => kind === 'videoinput' && deviceId && settings.deviceId && deviceId !== settings.deviceId)
          if (other) setAlternate({ deviceId: { exact: other.deviceId } })
        }
      } catch (error) {
        if (!closed) {
          stream?.getTracks().forEach((track) => track.stop())
          activeStream.current = null
          if (element) element.srcObject = null
          setReady(false)
          setCameraFailure(cameraError(error))
        }
      } finally {
        if (!closed) setStarting(false)
      }
    }

    void start()
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [choice, attempt])

  function restart(next: CameraChoice) {
    setReady(false)
    setStarting(true)
    setCameraFailure('')
    setCaptureFailure('')
    setAlternate(undefined)
    setChoice(next)
    setAttempt((current) => current + 1)
  }

  function takePhoto() {
    const element = video.current
    const stream = activeStream.current
    if (!element?.videoWidth || !element.videoHeight || !stream?.active || activeCapture.current || !remaining) return
    const canvas = document.createElement('canvas')
    canvas.width = element.videoWidth
    canvas.height = element.videoHeight
    const frame = canvas.getContext('2d')
    if (!frame) {
      setCaptureFailure('The photo could not be captured. Try again or upload a photo.')
      return
    }
    activeCapture.current = true
    setCapturing(true)
    setCaptureFailure('')
    frame.drawImage(element, 0, 0)
    canvas.toBlob((blob) => {
      activeCapture.current = false
      if (activeStream.current !== stream) return
      setCapturing(false)
      if (!blob || blob.size > maxSize) {
        setCaptureFailure(blob ? 'This photo exceeds the 8 MB limit. Retake it or upload a photo.' : 'The photo could not be captured. Try again.')
        return
      }
      const file = new File([blob], `Camera photo ${++photoCount.current}.jpg`, { type: 'image/jpeg' })
      setCapture({ file, preview: URL.createObjectURL(file) })
    }, 'image/jpeg', 1)
  }

  function resume() {
    setCapture(undefined)
    requestAnimationFrame(() => {
      const target = captureControl.current
      if (target && !target.disabled) target.focus()
      else cancel.current?.focus()
    })
  }

  return <dialog ref={dialog} className={`${photos.dialog} ${styles.dialog}`} aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header className={photos.dialogHeader}><h2 id={title}>Take Photo</h2></header>
    <div className={styles.preview} data-error={Boolean(cameraFailure)}>
      <video ref={video} autoPlay muted playsInline aria-label="Live camera preview" hidden={Boolean(capture || cameraFailure)}
        onPlaying={() => setReady(true)} />
      {capture && <img src={capture.preview} alt="Captured photo preview" />}
      {starting && !cameraFailure && <p role="status">Starting camera…</p>}
      {cameraFailure && !capture && <p className={photos.error} role="alert">{cameraFailure}</p>}
    </div>
    {captureFailure && <p className={photos.error} role="alert">{captureFailure}</p>}
    <p className={history.muted} role="status">{added > 0 && `${added} added to the draft form. `}{remaining > 0
      ? `${remaining} photo ${remaining === 1 ? 'slot' : 'slots'} available in this batch.`
      : 'This batch is full. Close the camera to review your photo drafts.'}</p>
    <div className={history.formActions}>
      <button ref={cancel} type="button" className={actions.secondary} onClick={close}>{added ? 'Done' : 'Cancel'}</button>
      {capture ? <>
        <button ref={reviewControl} type="button" className={actions.secondary} onClick={resume}>Retake</button>
        <button type="button" className={actions.primary} disabled={!remaining} onClick={() => {
          accept(capture.file)
          setAdded((count) => count + 1)
          resume()
        }}>Use Photo</button>
      </> : cameraFailure ? <>
        <button type="button" className={actions.secondary} onClick={() => restart(preferredCamera)}>Try Again</button>
        <button type="button" className={actions.primary} onClick={upload}>Upload Photos</button>
      </> : <>
        {alternate && <button type="button" className={actions.secondary} disabled={capturing}
          onClick={() => restart(alternate)}><SwitchCamera size={17} aria-hidden="true" /> Switch Camera</button>}
        <button ref={captureControl} type="button" className={actions.primary} disabled={!ready || starting || capturing || !remaining}
          onClick={takePhoto}><Camera size={17} aria-hidden="true" /> {capturing ? 'Capturing…' : 'Capture'}</button>
      </>}
    </div>
  </dialog>
}
