import axios from 'axios'

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  withCredentials: true,
  timeout: 8_000,
})

apiClient.interceptors.response.use(undefined, async error => {
  const code = error.response?.data?.error?.code
  if (code === 'AUTH_REQUIRED' && location.pathname.startsWith('/admin') && error.config?.url !== '/auth/me') {
    window.dispatchEvent(new Event('staff-expired'))
  }
  const actor = error.response?.headers?.['x-step-actor']
  if (!actor || error.response?.status !== 403 || error.config.staffRetried ||
      typeof code !== 'string' || !/^STEP_(identity|refund|codes|reset|staff|password)$/.test(code)) throw error
  const { verifyScope } = await import('./staff')
  await verifyScope(code.slice(5), actor)
  if (error.config.signal?.aborted) throw error
  error.config.headers.set('X-Step-Actor', actor)
  return apiClient.request({ ...error.config, staffRetried: true })
})
