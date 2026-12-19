import { createContext, useContext, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '../services/api/client'

const ReleaseContext = createContext(false)

export function usePublicRelease() {
  return useContext(ReleaseContext)
}

export function ReleaseGate({ children }: { children: (publicOnly: boolean) => ReactNode }) {
  const mode = useQuery({
    queryKey: ['site-mode'],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<{ publicOnly: boolean }>('/site-mode', { signal })
      if (typeof data?.publicOnly !== 'boolean') throw new Error('Invalid site mode.')
      return data.publicOnly
    },
    retry: false, staleTime: Infinity, refetchOnWindowFocus: false,
  })
  if (mode.isPending) return <main role="status">Loading website…</main>
  // An unavailable or invalid configuration cannot enable private features.
  const publicOnly = mode.data !== false
  return <ReleaseContext.Provider value={publicOnly}>{children(publicOnly)}</ReleaseContext.Provider>
}
