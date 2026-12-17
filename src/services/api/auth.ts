import { isAxiosError } from 'axios'
import type { ApiErrorResponse, AuthResponse, LoginRequest, RegisterRequest } from '../../types/api'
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
  const { data } = await apiClient.post<AuthResponse>('/auth/login', input)
  return data.user
}

export async function registerAccount(input: RegisterRequest) {
  const { data } = await apiClient.post<AuthResponse>('/auth/register', input)
  return data.user
}

export async function signOut() {
  await apiClient.post('/auth/logout')
}

export function authErrorMessage(error: unknown, fallback: string) {
  const message = isAxiosError<ApiErrorResponse>(error) ? error.response?.data?.error?.message : undefined
  return typeof message === 'string' ? message : fallback
}
