import type { PatientPhoto, PhotoUpload, PhotoSubmission, PhotoAngle } from '../../types/photos'
import { apiClient } from './client'

const adminPhotosPath = (patientId: string) => `/admin/patients/${encodeURIComponent(patientId)}/photos`

export async function getAdminPhotos(patientId: string, signal: AbortSignal) {
  return (await apiClient.get<{ items: PatientPhoto[]; visits: { id: string; visitDate: string; status: 'DRAFT' | 'PUBLISHED' }[] }>(
    adminPhotosPath(patientId), { signal },
  )).data
}

export async function getPatientPhotos(signal: AbortSignal) {
  return (await apiClient.get<PatientPhoto[]>('/account/photos', { signal })).data
}

export async function uploadPatientPhoto(patientId: string, file: File, metadata: PhotoUpload, onProgress: (percent: number) => void) {
  const data = new FormData()
  data.append('photo', file, 'upload')
  Object.entries(metadata).forEach(([name, value]) => { if (value) data.append(name, value) })
  await apiClient.post(adminPhotosPath(patientId), data, {
    onUploadProgress: ({ progress }) => onProgress(Math.round((progress ?? 0) * 100)),
  })
}

export async function publishPatientPhoto(patientId: string, id: string) {
  await apiClient.post(`${adminPhotosPath(patientId)}/${encodeURIComponent(id)}/publish`)
}

export function privatePhotoUrl(id: string, patientId?: string) {
  const root = patientId ? adminPhotosPath(patientId) : '/account/photos'
  return apiClient.getUri({ url: `${root}/${encodeURIComponent(id)}/content` })
}

const submissionsPath = (patientId?: string) => patientId
  ? `/admin/patients/${encodeURIComponent(patientId)}/photo-submissions`
  : '/account/photo-submissions'

export async function getPhotoSubmissions(signal: AbortSignal, patientId?: string) {
  return (await apiClient.get<PhotoSubmission[]>(submissionsPath(patientId), { signal })).data
}

export async function sendPhotoSubmission(file: File, angle: PhotoAngle, comments: string, signal: AbortSignal) {
  const data = new FormData()
  data.set('photo', file, 'upload')
  data.set('angle', angle)
  if (comments) data.set('comments', comments)
  return (await apiClient.post<{ id: string; duplicate: boolean }>(submissionsPath(), data, { signal, timeout: 45_000 })).data
}

export async function updatePhotoSubmission(patientId: string, id: string, action: 'review' | 'add-to-timeline') {
  await apiClient.post(`${submissionsPath(patientId)}/${encodeURIComponent(id)}/${action}`)
}

export function photoSubmissionUrl(id: string, patientId?: string) {
  return apiClient.getUri({ url: `${submissionsPath(patientId)}/${encodeURIComponent(id)}/content` })
}
