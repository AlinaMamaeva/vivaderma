import { useEffect, useState } from 'react'
import styles from './PatientPhotos.module.scss'

export const maxBatch = 8
export const maxSize = 8 * 1024 * 1024
export const supportedTypes = ['image/jpeg', 'image/png', 'image/webp']

export function LocalPhotoPreview({ file }: { file: File }) {
  const [url, setUrl] = useState('')

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  return <div className={styles.localPreview}>{url && <img src={url} alt="Selected photo preview" />}</div>
}
