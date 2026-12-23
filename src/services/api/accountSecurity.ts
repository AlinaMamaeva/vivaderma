import { apiClient } from './client'

const path = '/auth/security'
const identity = (id: string, signal?: AbortSignal) => ({ headers: { 'X-Private-Identity': id }, signal })
export type SessionInfo = { id: string; current: boolean; createdAt: string; expiresAt: string }
export type AccountSecurityInfo = { identityVerified?: boolean; emailVerifiedAt: string | null; provider: 'disabled' | 'mock' | 'resend'; sessions: SessionInfo[] }
export type Invitation = { id: string; state: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED'; createdAt: string;
  expiresAt: string; acceptedAt: string | null; linkedAt: string | null; delivery: { status: string } | null }
export type PatientInvitations = { email: string | null; emailVerified: boolean; linked: boolean; identityVerified: boolean;
  provider: AccountSecurityInfo['provider']; items: Invitation[] }
export const accountSecurityKey = ['account-security'] as const
export async function forgotPassword(email: string) { await apiClient.post(path + '/forgot-password', { email }) }
export async function resetPassword(token: string, password: string) { await apiClient.post(path + '/reset-password', { token, password }) }
export async function verifyEmail(id: string, token: string) { await apiClient.post(path + '/verify-email', { token }, identity(id)) }
export async function resendVerification(id: string) { await apiClient.post(path + '/resend-verification', {}, identity(id)) }
export async function acceptPatientInvitation(id: string, token: string) { await apiClient.post(path + '/invitations/accept', { token }, identity(id)) }
export async function getSecurity(id: string, signal: AbortSignal) {
  return (await apiClient.get<AccountSecurityInfo>(path + '/settings', identity(id, signal))).data
}
export async function getAcceptedInvitations(id: string, signal: AbortSignal) {
  return (await apiClient.get<Pick<Invitation, 'id' | 'acceptedAt' | 'expiresAt'>[]>(path + '/invitations', identity(id, signal))).data
}
export async function getLinkCode(id: string, invite: string) {
  return (await apiClient.post<{ code: string; expiresAt: string }>(path + '/invitations/' + invite + '/code', {}, identity(id))).data
}
export async function changePassword(id: string, current: string, password: string) {
  await apiClient.post(path + '/password', { current, password }, identity(id))
}
export async function removeSession(id: string, sessionId?: string) {
  await apiClient.delete(path + '/sessions' + (sessionId ? '/' + sessionId : ''), identity(id))
}
const invitePath = (patient: string) => '/admin/patients/' + patient + '/invitations'
export async function getPatientInvitations(id: string, patient: string, signal: AbortSignal) {
  return (await apiClient.get<PatientInvitations>(invitePath(patient), identity(id, signal))).data
}
export async function invitePatient(id: string, patient: string, resend: boolean, language: 'en' | 'ru') {
  return (await apiClient.post<PatientInvitations>(invitePath(patient), { resend, language }, identity(id))).data
}
export async function cancelInvitation(id: string, patient: string, invite: string) {
  await apiClient.delete(invitePath(patient) + '/' + invite, identity(id))
}
export async function approveLink(id: string, patient: string, invite: string, code: string) {
  await apiClient.post(invitePath(patient) + '/' + invite + '/link', { code, confirmedIdentity: true }, identity(id))
}
