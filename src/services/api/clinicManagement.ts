import { apiClient } from './client'

export type Category = { id: string; name: string; acneProgram: boolean }
export type TreatmentDraft = {
  name: string
  categoryId: string | null
  summary: string
  details: string
  preparation: string | null
  aftercare: string | null
  priceCents: number | null
  duration: number
  displayOrder: number
  isActive: boolean
}
export type CatalogTreatment = Omit<TreatmentDraft, 'categoryId' | 'isActive'> & {
  id: string
  category: Category | null
  hasImage: boolean
}
export type ManagedTreatment = CatalogTreatment & Pick<TreatmentDraft, 'categoryId' | 'isActive'>
export type Interval = { start: string; end: string }
export type ScheduleException = { from: string; to: string; interval: Interval | null; label: string }
export type ScheduleDraft = {
  weekly: Interval[][]
  exceptions: ScheduleException[]
  slotMinutes: number
  minAdvanceMinutes: number
  maxBookingDays: number
}
export type ClinicSchedule = ScheduleDraft & { timeZone: string }
type ScheduleResult = {
  settings: ClinicSchedule
  conflicts: Array<{ id: string; startsAt: string; endsAt: string; treatmentName: string }>
}

export async function getCatalog(program: 'all' | 'acne', signal: AbortSignal) {
  return (await apiClient.get<CatalogTreatment[]>('/treatments', { params: { program }, signal })).data
}

export async function getManagedTreatments(params: { search?: string; categoryId?: string; status?: string }, signal: AbortSignal) {
  return (await apiClient.get<ManagedTreatment[]>('/admin/treatments', { params, signal })).data
}

export async function getCategories(signal: AbortSignal) {
  return (await apiClient.get<Category[]>('/admin/treatment-categories', { signal })).data
}

export async function saveTreatment(draft: TreatmentDraft, id?: string) {
  const url = '/admin/treatments'
  const response = id ? await apiClient.put<{ id: string }>(`${url}/${id}`, draft) : await apiClient.post<{ id: string }>(url, draft)
  return response.data
}

export async function saveCategory(draft: Omit<Category, 'id'>, id?: string) {
  const url = '/admin/treatment-categories'
  if (id) await apiClient.put(`${url}/${id}`, draft)
  else await apiClient.post(url, draft)
}

export function treatmentImageUrl(id: string, admin = false, version?: number) {
  return apiClient.getUri({ url: `${admin ? '/admin' : ''}/treatments/${id}/image`, params: { version } })
}

export async function uploadTreatmentImage(id: string, file: File) {
  const form = new FormData()
  form.set('photo', file)
  await apiClient.put(`/admin/treatments/${id}/image`, form)
}

const schedulePath = '/admin/settings/schedule'
export async function getClinicSchedule(signal: AbortSignal) {
  return (await apiClient.get<ClinicSchedule>(schedulePath, { signal })).data
}

export async function changeClinicSchedule(draft: ScheduleDraft, save: boolean) {
  const result = save
    ? await apiClient.put<ScheduleResult>(schedulePath, draft)
    : await apiClient.post<ScheduleResult>(`${schedulePath}/preview`, draft)
  return result.data
}
