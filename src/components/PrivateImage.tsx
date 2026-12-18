import { useLayoutEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { subscribeImage } from '../services/privateImages'
import styles from './PatientPhotos.module.scss'

type Props = {
  src: string
  alt: string
  open?: () => void
  label?: string
}

export function PrivateImage(props: Props) {
  const { user, imagesHidden } = useAuth()
  if (!user || imagesHidden) return null
  // Remount before paint even when React reuses a tile across patient routes.
  return <ImageView key={JSON.stringify([user.id, props.src])} actor={user.id} {...props} />
}

function ImageView({ actor, src, alt, open, label }: Props & { actor: string }) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  const target = useRef<HTMLSpanElement>(null)
  const subscription = useRef<ReturnType<typeof subscribeImage> | null>(null)
  const preview = !open
  const { verifyViewer } = useAuth()

  useLayoutEffect(() => {
    let disposed = false
    const node = target.current!
    const subscribe = (rank: number) => {
      if (disposed) return
      if (subscription.current) return subscription.current.prioritize(rank)
      subscription.current = subscribeImage(actor, src, rank, result => {
        setUrl(result && 'url' in result ? result.url : undefined)
        setFailed(!!result && 'error' in result)
      })
    }
    let observer: IntersectionObserver | undefined
    if (preview) {
      // A thumbnail may still own the URL after remote session revocation.
      void verifyViewer().then(valid => { if (valid) subscribe(2) })
    } else if (!window.IntersectionObserver) subscribe(1)
    else {
      observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) subscribe(1)
        else subscription.current?.prioritize(0)
      })
      observer.observe(node)
    }
    return () => {
      disposed = true
      observer?.takeRecords()
      observer?.disconnect()
      subscription.current?.unsubscribe()
      subscription.current = null
    }
  }, [actor, src, preview, verifyViewer])

  const image = url && !failed
    ? <img src={url} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <span role="status">{failed ? 'Photo could not be loaded.' : 'Loading photo…'}</span>

  return <span ref={target} className={styles.privateImage}>
    {failed ? <span className={styles.photoFailure}>{image}
      <button type="button" onClick={() => subscription.current?.retry()}>Retry</button>
    </span> : open ? <button className={styles.imageButton} type="button" aria-label={label} onClick={open}>
      {image}
    </button> : image}
  </span>
}
