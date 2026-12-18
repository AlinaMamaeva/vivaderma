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

type MessageCounts = { all: number; read: number; unread: number }
type MessageInbox = AdminPageResult<AdminMessage & { preview: string }> & { stats: MessageCounts; tabs: MessageCounts }

export async function getAdminMessages(params: AdminFilters<ReadStatus>, signal: AbortSignal) {
  return (await apiClient.get<MessageInbox>('/admin/messages', { params, signal })).data
}

export async function getAdminMessage(id: string, signal: AbortSignal) {
  return (await apiClient.get<AdminMessage & { message: string }>(`/admin/messages/${encodeURIComponent(id)}`, { signal })).data
}

type CallbackCounts = Record<CallbackStatus | 'all', number>
type CallbackInbox = AdminPageResult<AdminCallback> & { stats: CallbackCounts; tabs: CallbackCounts }

export async function getAdminCallbacks(params: AdminFilters<CallbackStatus>, signal: AbortSignal) {
  return (await apiClient.get<CallbackInbox>('/admin/callbacks', { params, signal })).data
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
