import type { AdminCarePlan, AdminVisit, CarePlanView, PlanDraft, PublishedVisit, VisitDraft } from '../../types/clinical'
import { isAxiosError } from 'axios'
import { apiClient, retryQuery } from './client'

const retryTransient = retryQuery(3)
export function retryClinicalRead(attempt: number, error: Error) {
  if (isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0)) return false
  return retryTransient(attempt, error)
}

const path = (patientId: string, area: 'visits' | 'care-plans', id?: string) =>
  `/admin/patients/${encodeURIComponent(patientId)}/${area}${id ? '/' + encodeURIComponent(id) : ''}`

export async function getAdminVisits(patientId: string, signal: AbortSignal) {
  return (await apiClient.get<{
    items: AdminVisit[]
    appointments: { id: string; startsAt: string; treatment: { name: string } }[]
    timeZone: string
  }>(path(patientId, 'visits'), { signal })).data
}

export async function saveAdminVisit(patientId: string, input: VisitDraft, id?: string) {
  return (await apiClient.request<{ id: string }>({
    method: id ? 'PATCH' : 'POST', url: path(patientId, 'visits', id), data: input,
  })).data
}

export async function createVisitCorrection(patientId: string, id: string) {
  return (await apiClient.post<{ id: string }>(path(patientId, 'visits', id) + '/correction')).data
}

export async function publishAdminVisit(patientId: string, id: string) {
  await apiClient.post(path(patientId, 'visits', id) + '/publish')
}

export async function getAdminPlans(patientId: string, signal: AbortSignal) {
  return (await apiClient.get<{
    items: AdminCarePlan[]
    visits: { id: string; visitDate: string; reason: string }[]
  }>(path(patientId, 'care-plans'), { signal })).data
}

export async function saveAdminPlan(patientId: string, input: PlanDraft, id?: string) {
  return (await apiClient.request<{ id: string }>({
    method: id ? 'PATCH' : 'POST', url: path(patientId, 'care-plans', id), data: input,
  })).data
}

export async function publishAdminPlan(patientId: string, id: string) {
  await apiClient.post(path(patientId, 'care-plans', id) + '/publish')
}

export async function getPublishedVisits(signal: AbortSignal) {
  return (await apiClient.get<PublishedVisit[]>('/account/visits', { signal })).data
}

export async function getPublishedPlans(signal: AbortSignal) {
  return (await apiClient.get<CarePlanView[]>('/account/care-plans', { signal })).data
}
