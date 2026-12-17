import type { AdminPageResult } from '../../types/admin'
import type { AppointmentPeriod, PatientAccountFilter, PatientAppointmentPage, PatientDirectoryStats, PatientListRow, PatientOverviewSummary, PatientProfile, ProfileInput } from '../../types/patients'
import { apiClient } from './client'

export async function getAdminPatients(params: { page: number; limit: number; search?: string; account?: PatientAccountFilter }, signal: AbortSignal) {
  return (await apiClient.get<AdminPageResult<PatientListRow> & { stats: PatientDirectoryStats; timeZone: string }>('/admin/patients', { params, signal })).data
}

export async function getAdminPatient(id: string, signal: AbortSignal) {
  return (await apiClient.get<PatientProfile>(`/admin/patients/${id}`, { signal })).data
}

export async function getAdminPatientOverview(id: string, signal: AbortSignal) {
  return (await apiClient.get<PatientOverviewSummary>(`/admin/patients/${id}/overview`, { signal })).data
}

export async function createAdminPatient(input: ProfileInput) {
  return (await apiClient.post<PatientProfile>('/admin/patients', input)).data
}

export async function updateAdminPatient(id: string, input: ProfileInput) {
  return (await apiClient.patch<PatientProfile>(`/admin/patients/${id}`, input)).data
}

export async function getAdminPatientAppointments(id: string, params: { page: number; limit: number }, signal: AbortSignal) {
  return (await apiClient.get<PatientAppointmentPage>(`/admin/patients/${id}/appointments`, { params, signal })).data
}

export async function getPatientProfile(signal: AbortSignal) {
  return (await apiClient.get<PatientProfile>('/account/profile', { signal })).data
}

export async function updatePatientProfile(input: ProfileInput) {
  return (await apiClient.patch<PatientProfile>('/account/profile', input)).data
}

export async function getPatientAppointments(params: { page: number; limit: number; period: AppointmentPeriod; record?: string }, signal: AbortSignal) {
  return (await apiClient.get<PatientAppointmentPage>('/account/appointments', { params, signal })).data
}
