import type { AppointmentAvailability } from '../../types/api'
import type { AdminAppointment, AdminCallback, AdminFilters, AdminMessage, AdminOverview, AdminPageResult, AppointmentFilters, AppointmentStats, AppointmentStatus, CallbackStatus, ReadStatus } from '../../types/admin'
import { apiClient } from './client'

export async function getAdminOverview(signal: AbortSignal) {
  return (await apiClient.get<AdminOverview>('/admin/dashboard', { signal })).data
}

export async function getAdminAppointments(params: AppointmentFilters, signal: AbortSignal) {
  return (await apiClient.get<AdminPageResult<AdminAppointment> & { timeZone: string; stats: AppointmentStats }>('/admin/appointments', { params, signal })).data
}

export async function getAdminAppointment(id: string, signal: AbortSignal) {
  return (await apiClient.get<{ appointment: AdminAppointment; timeZone: string }>(`/admin/appointments/${id}`, { signal })).data
}

export async function getAdminMessages(params: AdminFilters<ReadStatus>, signal: AbortSignal) {
  return (await apiClient.get<AdminPageResult<AdminMessage>>('/admin/messages', { params, signal })).data
}

export async function getAdminMessage(id: string, signal: AbortSignal) {
  return (await apiClient.get<AdminMessage & { message: string }>(`/admin/messages/${id}`, { signal })).data
}

export async function getAdminCallbacks(params: AdminFilters<CallbackStatus>, signal: AbortSignal) {
  return (await apiClient.get<AdminPageResult<AdminCallback>>('/admin/callbacks', { params, signal })).data
}

export async function setAppointmentStatus({ id, status }: { id: string; status: AppointmentStatus }) {
  await apiClient.patch(`/admin/appointments/${id}/status`, { status })
}

export async function setMessageRead({ id, isRead }: { id: string; isRead: boolean }) {
  await apiClient.patch(`/admin/messages/${id}/read`, { isRead })
}

export async function setCallbackStatus({ id, status }: { id: string; status: CallbackStatus }) {
  await apiClient.patch(`/admin/callbacks/${id}/status`, { status })
}

export async function getAdminRescheduleAvailability(id: string, signal: AbortSignal) {
  return (await apiClient.get<AppointmentAvailability>(`/admin/appointments/${id}/schedule`, { signal })).data
}

export async function rescheduleAdminAppointment({ id, date, startsAt }: { id: string; date: string; startsAt: string }) {
  await apiClient.patch(`/admin/appointments/${id}/schedule`, { date, startsAt })
}
