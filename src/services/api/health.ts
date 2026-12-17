import type { ApiRequestOptions, HealthResponse } from '../../types/api'
import { apiClient } from './client'

export async function getHealth({ signal }: ApiRequestOptions = {}): Promise<HealthResponse> {
  const { data } = await apiClient.get<HealthResponse>('/health', { signal })
  if (data?.status !== 'ok' || data.database !== 'connected') {
    throw new Error('Unexpected health response.')
  }
  return data
}
