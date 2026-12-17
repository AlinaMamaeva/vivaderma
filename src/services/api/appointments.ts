import { type ApiRequestOptions, type AppointmentAvailability, type AppointmentRequest, type AppointmentResponse, type Treatment } from '../../types/api'
import { apiClient } from './client'

export async function getTreatments({ signal }: ApiRequestOptions = {}) {
  const { data } = await apiClient.get<Treatment[]>('/treatments', { signal })
  return data
}

export async function getAppointmentAvailability(treatmentId: string, { signal }: ApiRequestOptions = {}) {
  const { data } = await apiClient.get<AppointmentAvailability>('/appointments/availability', {
    params: { treatmentId },
    signal,
  })
  return data
}

export async function bookAppointment(request: AppointmentRequest) {
  const { data, status } = await apiClient.post<AppointmentResponse>('/appointments', request)
  if (status !== 201 || typeof data?.id !== 'string' || data.status !== 'PENDING'
    || typeof data.treatmentName !== 'string' || !data.treatmentName.trim()
    || typeof data.startsAt !== 'string' || !Number.isFinite(Date.parse(data.startsAt))
    || typeof data.timeZone !== 'string' || !isTimeZone(data.timeZone)) {
    throw new Error('Unexpected appointment response.')
  }
  return data
}

function isTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}
