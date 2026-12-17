import { apiClient } from './client'

export const smsCategories = ['APPOINTMENTS', 'ACCOUNT', 'ORDERS'] as const
export const smsStatuses = ['PENDING', 'PROCESSING', 'SUBMITTED', 'DELIVERED', 'FAILED', 'UNDELIVERED', 'CANCELLED'] as const
export const smsEvents = ['APPOINTMENT_REQUESTED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_RESCHEDULED',
  'APPOINTMENT_REMINDER', 'PATIENT_MESSAGE', 'VISIT_PUBLISHED', 'SKINCARE_PLAN_PUBLISHED',
  'ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_PICKUP', 'ACCOUNT_NOTICE'] as const
export type SmsEvent = typeof smsEvents[number]
export type SmsStatus = typeof smsStatuses[number]
export type SmsProvider = 'disabled' | 'mock' | 'twilio'
export type SmsChoices = { phone: string; categories: (typeof smsCategories[number])[]; language: 'en' | 'ru' }
export type SmsPreference = SmsChoices & {
  verified: boolean; optedIn: boolean; optedOutByCarrier: boolean; consentAt: string | null; provider: SmsProvider
}
export type SmsSettings = { reminders: boolean; reminderHours: number; quietStart: number; quietEnd: number;
  enabledEvents: SmsEvent[]; shortTemplates: SmsEvent[] }
type SmsDelivery = {
  id: string; event: SmsEvent; status: SmsStatus; phoneSuffix: string; createdAt: string; dueAt: string;
  submittedAt: string | null; deliveredAt: string | null; failure: string | null; attempts: number
}
type AdminSmsPage = { provider: SmsProvider; items: SmsDelivery[]; total: number;
  stats: { submitted: number; delivered: number; failed: number; pending: number } }
export const smsConfig = (userId: string, signal?: AbortSignal) => ({ headers: { 'X-Private-Identity': userId }, signal })
export const getSmsPreference = async (userId: string, signal: AbortSignal) =>
  (await apiClient.get<SmsPreference>('/account/sms', smsConfig(userId, signal))).data
export const saveSmsPreference = async (userId: string, input: SmsChoices & { optIn: boolean }) =>
  (await apiClient.put<SmsPreference>('/account/sms', input, smsConfig(userId))).data
export async function startSmsVerification(userId: string) { await apiClient.post('/account/sms/verification', {}, smsConfig(userId)) }
export const verifySms = async (userId: string, code: string) =>
  (await apiClient.post<SmsPreference>('/account/sms/verification/check', { code }, smsConfig(userId))).data
export const getSmsAdmin = async (userId: string, params: { page: number; search?: string; status?: string; event?: string }, signal: AbortSignal) =>
  (await apiClient.get<AdminSmsPage>('/admin/sms', { ...smsConfig(userId, signal), params })).data
export const getSmsSettings = async (userId: string, signal: AbortSignal) =>
  (await apiClient.get<SmsSettings>('/admin/sms/settings', smsConfig(userId, signal))).data
export const saveSmsSettings = async (userId: string, settings: SmsSettings) =>
  (await apiClient.put<SmsSettings>('/admin/sms/settings', settings, smsConfig(userId))).data
export async function retrySms(userId: string, id: string) { await apiClient.post('/admin/sms/' + id + '/retry', {}, smsConfig(userId)) }
export async function triggerSms(userId: string, patientId: string) { await apiClient.post('/admin/sms/trigger', { patientId }, smsConfig(userId)) }

export type SmsNoticePreview = {
  linked: boolean; verified: boolean; consent: boolean; suppressed: boolean; enabled: boolean
  provider: SmsProvider; alreadyQueued: boolean; eligible: boolean; message: string | null
}
export const getSmsNoticePreview = async (userId: string, patientId: string, signal: AbortSignal) =>
  (await apiClient.get<SmsNoticePreview>('/admin/sms/preview/' + patientId, smsConfig(userId, signal))).data
