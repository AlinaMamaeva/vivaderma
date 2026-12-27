import { useEffect, useRef, useState } from 'react'
import styles from './PatientPhotos.module.scss'

export const maxBatch = 8
export const maxSize = 8 * 1024 * 1024
export const supportedTypes = ['image/jpeg', 'image/png', 'image/webp']

export function ImagePreview({ file, alt = '' }: { file: File; alt?: string }) {
  const [preview, setPreview] = useState<{ file: File; url: string; fallback?: boolean }>()

  useEffect(() => {
    const url = URL.createObjectURL(file)
    setPreview({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file])

  if (preview?.file !== file) return null
  if (preview.fallback) return <FileCanvas key={preview.url} file={file} alt={alt} />
  return <img key={preview.url} src={preview.url} alt={alt} onError={() => {
    setPreview(current => current === preview ? { ...current, fallback: true } : current)
  }} />
}

// Decode the original bytes locally if the browser cannot load the blob URL.
function FileCanvas({ file, alt }: { file: File; alt: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    async function draw() {
      const bitmap = await createImageBitmap(file)
      try {
        if (!active || !canvas.current) return
        const target = canvas.current
        const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height))
        target.width = Math.max(1, Math.round(bitmap.width * scale))
        target.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = target.getContext('2d')
        if (!context) throw new Error('Preview unavailable')
        context.drawImage(bitmap, 0, 0, target.width, target.height)
      } finally {
        bitmap.close()
      }
    }
    void draw().catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [file])

  if (failed) return <span role="alert" title="Cannot read this image. Choose another file.">
    {alt ? 'Cannot read this image. Choose another file.' : 'Invalid image'}
  </span>
  return <canvas ref={canvas} role="img" aria-label={alt || 'Image preview'} />
}

export function LocalPhotoPreview({ file }: { file: File }) {
  return <div className={styles.localPreview}><ImagePreview file={file} alt="Selected photo preview" /></div>
}
