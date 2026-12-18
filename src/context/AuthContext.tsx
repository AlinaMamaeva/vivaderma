import { useLocation } from 'react-router'
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getCurrentUser, registerAccount, signIn, signOut } from '../services/api/auth'
import { cartKey } from '../services/api/cart'
import { messagesKey, notificationsKey } from '../services/api/messaging'
import type { AuthUser, LoginRequest, RegisterRequest, UserRole } from '../types/api'

type AuthState = {
  user: AuthUser | null
  loading: boolean
  failed: boolean
  refresh: () => void
  login: (input: LoginRequest) => Promise<void>
  register: (input: RegisterRequest) => Promise<void>
  logout: () => Promise<void>
}

const sessionKey = ['auth', 'me']
const AuthContext = createContext<AuthState | null>(null)

export function dashboardPath(role: UserRole) {
  return role === 'ADMIN' ? '/admin' : '/account'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: ({ signal }) => getCurrentUser(signal),
    retry: false,
    staleTime: 30_000,
  })

  const location = useLocation()
  useEffect(() => () => { window.dispatchEvent(new Event('staff-close')) }, [location.key])
  const previousIdentity = useRef<string | null>(null)
  useEffect(() => {
    if (session.data === undefined) return
    const identity = session.data?.id ?? null
    const previous = previousIdentity.current
    previousIdentity.current = identity
    if (previous !== identity) client.removeQueries({ queryKey: cartKey, predicate: ({ queryKey }) => queryKey[1] !== identity })
    if (previous && previous !== identity) {
      window.dispatchEvent(new Event('staff-close'))
      client.removeQueries({
        predicate: ({ queryKey }) => queryKey[0] === 'admin' || queryKey[0] === 'payment-status' || (['sms', 'writing', 'account-security'].includes(String(queryKey[0])) && queryKey[1] === previous) || queryKey[0] === messagesKey[0] || queryKey[0] === notificationsKey[0] || (queryKey[0] === 'account' && queryKey[1] === previous),
      })
      client.getMutationCache().clear()
    }
  }, [client, session.data])

  async function updateSession(user: AuthUser | null) {
    await Promise.all([client.cancelQueries({ queryKey: sessionKey }), client.cancelQueries({ queryKey: cartKey }), client.cancelQueries({ queryKey: messagesKey }), client.cancelQueries({ queryKey: notificationsKey }), client.cancelQueries({ queryKey: ['sms'] }), client.cancelQueries({ queryKey: ['writing'] })])
    client.removeQueries({ queryKey: cartKey })
    client.removeQueries({ queryKey: ['admin'] })
    client.removeQueries({ queryKey: ['account'] })
    client.removeQueries({ queryKey: ['payment-status'] })
    client.removeQueries({ queryKey: messagesKey })
    client.removeQueries({ queryKey: notificationsKey })
    client.removeQueries({ queryKey: ['sms'] })
    client.removeQueries({ queryKey: ['writing'] })
    client.removeQueries({ queryKey: ['account-security'] })
    client.getMutationCache().clear()
    client.setQueryData(sessionKey, user)
  }

  return (
    <AuthContext.Provider value={{
      user: session.data ?? null,
      loading: session.isPending,
      failed: session.isError,
      refresh: () => { void session.refetch() },
      login: async (input) => { await updateSession(await signIn(input)) },
      register: async (input) => { await updateSession(await registerAccount(input)) },
      logout: async () => { await signOut(); await updateSession(null) },
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth requires AuthProvider.')
  return value
}
