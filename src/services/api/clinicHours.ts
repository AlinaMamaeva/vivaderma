import { apiClient } from './client'

export type ClinicHours = {
  timeZone: string
  weekly: { start: string; end: string }[][]
}

export const clinicHoursKey = ['clinic', 'hours'] as const

export async function getClinicHours(signal: AbortSignal) {
  const { data } = await apiClient.get<ClinicHours>('/clinic/hours', { signal })
  return data
}
