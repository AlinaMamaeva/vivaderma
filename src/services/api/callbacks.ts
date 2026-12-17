import { isAxiosError } from 'axios'
import type { ApiErrorResponse, CallbackRequest, CallbackResponse } from '../../types/api'
import { apiClient } from './client'

export async function submitCallback(request: CallbackRequest): Promise<CallbackResponse> {
  try {
    const { data } = await apiClient.post<CallbackResponse>('/callbacks', request)
    if (typeof data?.id !== 'string') throw new Error('We could not send your request. Please try again.')
    return data
  } catch (error) {
    if (!isAxiosError<ApiErrorResponse>(error)) throw error
    const message = error.response?.data?.error?.message
    throw new Error(typeof message === 'string' ? message : 'We could not send your request. Please try again.')
  }
}
