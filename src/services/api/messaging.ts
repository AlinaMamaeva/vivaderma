import { isAxiosError } from 'axios'
import type { ApiErrorResponse } from '../../types/api'
import { apiClient } from './client'

export const messagesKey = ['patient-messaging']
export const notificationsKey = ['in-app-notifications']
export type MessagingRole = 'ADMIN' | 'PATIENT'
export type MessagingIdentity = { id: string; role: MessagingRole }

export type MessagingPatient = { id: string; fullName: string; hasAccount: boolean; eligible: boolean; conversationId: string | null }
export type InboxConversation = { id: string; patient: MessagingPatient; unread: number; updatedAt: string; latest?: { senderRole: MessagingRole; createdAt: string } | null }
export type ConversationMessage = {
  id: string; senderRole: MessagingRole; own: boolean; content: string; createdAt: string; readAt: string | null; viewed?: boolean
}
export type ConversationPage = { items: ConversationMessage[]; before: string | null; unread: number; patient?: MessagingPatient }
export type NotificationFilter = 'all' | 'unread' | 'read'
export type NotificationItem = { id: string; type: string; text: string; href: string | null; createdAt: string; readAt: string | null }
type NotificationPage = { items: NotificationItem[]; total: number; unread: number }
type Page<T> = { items: T[]; total: number }

const staff = '/admin/patient-messages'
const patient = '/account/messages'
const basePath = (role: MessagingRole) => role === 'ADMIN' ? staff : patient
const headers = (id: string) => ({ 'X-Private-Identity': id })

export async function getMessagingPatients(identity: string, page: number, search: string, signal: AbortSignal) {
  return (await apiClient.get<Page<MessagingPatient>>(staff + '/patients', { params: { page, search }, headers: headers(identity), signal })).data
}
export async function getMessagingPatient(identity: string, id: string, signal: AbortSignal) {
  return (await apiClient.get<MessagingPatient>(staff + '/patients/' + id, { headers: headers(identity), signal })).data
}
export async function getConversations(identity: string, page: number, search: string, signal: AbortSignal, unread = false) {
  const load = async (currentPage: number, limit: number, filter?: 'unread') =>
    (await apiClient.get<Page<InboxConversation>>(staff + '/conversations', {
      params: { page: currentPage, limit, search, filter }, headers: headers(identity), signal,
    })).data
  const pageSize = 10
  if (!unread) return load(page, pageSize)
  try {
    return await load(page, pageSize, 'unread')
  } catch (error) {
    if (!isAxiosError<ApiErrorResponse>(error) || error.response?.status !== 400 ||
        error.response.data?.error?.code !== 'INVALID_REQUEST') throw error
    // Older local API processes only support the unfiltered inbox.
    const first = await load(1, 50)
    const matches = first.items.filter((item) => item.unread > 0)
    for (let next = 2; next <= Math.ceil(first.total / 50); next += 1) {
      const batch = await load(next, 50)
      matches.push(...batch.items.filter((item) => item.unread > 0))
    }
    return { items: matches.slice((page - 1) * pageSize, page * pageSize), total: matches.length }
  }
}
export async function getOwnMessaging(identity: string, signal: AbortSignal) {
  return (await apiClient.get<{ eligible: boolean; conversationId: string | null }>(patient + '/conversation', { headers: headers(identity), signal })).data
}
export async function issueMessagingCode(identity: string) {
  return (await apiClient.post<{ code: string; expiresAt: string }>(patient + '/verify-code', {}, { headers: headers(identity) })).data
}
export async function verifyMessagingAccount(identity: string, patientId: string, code: string) {
  await apiClient.post(staff + '/patients/' + patientId + '/verify', { code }, { headers: headers(identity) })
}
export async function startConversation(identity: string, patientId: string) {
  return (await apiClient.post<{ id: string }>(staff + '/patients/' + patientId + '/conversation', {}, { headers: headers(identity) })).data
}
export async function getConversation(actor: MessagingIdentity, id: string, before: string | null, signal: AbortSignal) {
  return (await apiClient.get<ConversationPage>(basePath(actor.role) + '/conversations/' + id, {
    params: { before: before ?? undefined }, headers: headers(actor.id), signal,
  })).data
}
export async function sendConversationMessage(actor: MessagingIdentity, id: string, content: string, requestId: string) {
  return (await apiClient.post<{ id: string }>(basePath(actor.role) + '/conversations/' + id + '/messages', {
    content, requestId,
  }, { headers: headers(actor.id) })).data
}
export async function markConversationRead(actor: MessagingIdentity, id: string, viewed: string[]) {
  await apiClient.post(basePath(actor.role) + '/conversations/' + id + '/read', { viewed }, { headers: headers(actor.id) })
}
async function notificationPage(identity: string, page: number, limit: number, signal: AbortSignal, filter?: 'unread' | 'read') {
  return (await apiClient.get<NotificationPage>('/notifications', { params: { page, limit, filter }, headers: headers(identity), signal })).data
}

async function filterLegacyNotifications(identity: string, page: number, limit: number, signal: AbortSignal, filter: 'unread' | 'read') {
  // Older API processes accept only page and limit. Scan their private feed before slicing the requested filtered page.
  const batchSize = 50
  const start = (page - 1) * limit
  const end = start + limit
  const first = await notificationPage(identity, 1, batchSize, signal)
  const total = filter === 'unread' ? first.unread : first.total - first.unread
  const items: NotificationItem[] = []
  let matches = 0

  if (start < total) {
    let batch = first
    for (let next = 2; ; next += 1) {
      for (const item of batch.items) {
        if (filter === 'read' ? !item.readAt : item.readAt) continue
        if (matches >= start && matches < end) items.push(item)
        matches += 1
      }
      if (matches >= Math.min(end, total) || batch.items.length < batchSize || (next - 1) * batchSize >= first.total) break
      batch = await notificationPage(identity, next, batchSize, signal)
    }
  }

  return { items, total, unread: first.unread }
}

export async function getNotifications(identity: string, page: number, limit: number, signal: AbortSignal, filter: NotificationFilter = 'all') {
  if (filter === 'all') return notificationPage(identity, page, limit, signal)
  try {
    return await notificationPage(identity, page, limit, signal, filter)
  } catch (error) {
    if (!isAxiosError<ApiErrorResponse>(error) || error.response?.status !== 400 ||
        error.response.data?.error?.code !== 'INVALID_REQUEST') throw error
    return filterLegacyNotifications(identity, page, limit, signal, filter)
  }
}
export async function readNotification(identity: string, id?: string) {
  await apiClient.post(id ? '/notifications/' + id + '/read' : '/notifications/read-all', {}, { headers: headers(identity) })
}
