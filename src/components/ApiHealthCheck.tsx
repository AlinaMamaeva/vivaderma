import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getHealth } from '../services/api/health'

export function ApiHealthCheck() {
  const { status } = useQuery({
    queryKey: ['api', 'health'],
    queryFn: ({ signal }) => getHealth({ signal }),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })

  useEffect(() => {
    if (status === 'success') console.info('Viva Derma API and PostgreSQL are reachable.')
    if (status === 'error') console.warn('Viva Derma API health check failed. Check the backend URL and PostgreSQL.')
  }, [status])

  return null
}
