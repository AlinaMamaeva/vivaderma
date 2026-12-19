import { isAxiosError } from 'axios'
import type { ApiErrorResponse, AuthResponse, LoginRequest, RegistrationCompletionRequest } from '../../types/api'
import { apiClient } from './client'

export async function getCurrentUser(signal?: AbortSignal) {
  try {
    const { data } = await apiClient.get<AuthResponse>('/auth/me', { signal })
    return data.user
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 401) return null
    throw error
  }
}

export async function signIn(input: LoginRequest) {
  type Flow = AuthResponse & { mode?: string; qr?: string; manual?: string; recoveryCodes?: string[] }
  let { data } = await apiClient.post<Flow>('/auth/login', input)
  if (data.user) return data.user
  const { promptStaff, showCodes } = await import('./staff')
  if (data.mode === 'authorize') {
    data = await promptStaff({ title: 'Set up secure access', grant: true, hint: 'Enter the one-use authorization from your clinic operator.' },
      async enrollment => (await apiClient.post<Flow>('/auth/login', { ...input, enrollment })).data)
  }
  const setup = data.mode === 'enroll'
  const result = await promptStaff({ title: setup ? 'Connect your authenticator' : 'Verify your sign-in',
    hint: setup ? 'Scan this QR code or enter the setup key manually. Then enter the code from your app.' : 'Enter a new code from your authenticator app.',
    recovery: !setup, manual: data.manual, qr: data.qr },
    async code => (await apiClient.post<Flow>('/auth/staff/verify', { code })).data)
  if (result.recoveryCodes) await showCodes(result.recoveryCodes)
  return result.user
}

export async function requestRegistration(email: string) {
  await apiClient.post('/auth/register', { email })
}

export async function verifyRegistrationLink(token: string, signal?: AbortSignal) {
  await apiClient.post('/auth/register/verify', { token }, { signal })
}

export async function completeRegistration(input: RegistrationCompletionRequest) {
  const { data } = await apiClient.post<AuthResponse>('/auth/register/complete', input)
  return data.user
}

export async function signOut() {
  await apiClient.post('/auth/logout')
}

export function authErrorMessage(error: unknown, fallback: string) {
  const message = isAxiosError<ApiErrorResponse>(error) ? error.response?.data?.error?.message : undefined
  return typeof message === 'string' ? message : fallback
}
