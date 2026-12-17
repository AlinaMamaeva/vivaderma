import { isAxiosError } from 'axios'
import type { ApiErrorResponse, ContactRequest, ContactResponse } from '../../types/api'
import { apiClient } from './client'

const fallback = 'We could not send your message. Please try again.'

export async function submitContact(request: ContactRequest): Promise<ContactResponse> {
  try {
    const { data, status } = await apiClient.post<ContactResponse>('/contact', request)
    if (status !== 201 || typeof data?.id !== 'string') throw new Error(fallback)
    return data
  } catch (error) {
    const message = isAxiosError<ApiErrorResponse>(error) ? error.response?.data?.error?.message : undefined
    throw new Error(typeof message === 'string' ? message : fallback)
  }
}
