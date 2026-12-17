import type { AdminRoutine, PatientRoutine } from '../../types/routine'
import { apiClient } from './client'

export async function getPatientRoutine(date: string | undefined, signal: AbortSignal) {
  return (await apiClient.get<PatientRoutine>('/account/routine', { params: { date }, signal })).data
}

export async function saveRoutineStep(date: string, id: string, completed: boolean) {
  await apiClient.put(`/account/routine/${encodeURIComponent(date)}/steps/${encodeURIComponent(id)}`, { completed })
}

export async function saveRoutineFeedback(date: string, carePlanId: string, text: string) {
  await apiClient.put(`/account/routine/${encodeURIComponent(date)}/feedback`, { carePlanId, text })
}

export async function getAdminRoutine(patientId: string, params: { from?: string; to?: string }, signal: AbortSignal) {
  return (await apiClient.get<AdminRoutine>(`/admin/patients/${encodeURIComponent(patientId)}/routine-progress`, { params, signal })).data
}
