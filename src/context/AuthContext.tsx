import { useLocation } from 'react-router'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { getCurrentUser, completeRegistration, signIn, signOut } from '../services/api/auth'
import { clearPrivateImages } from '../services/privateImages'
import { cartKey } from '../services/api/cart'
import { messagesKey, notificationsKey } from '../services/api/messaging'
import type { AuthUser, LoginRequest, RegistrationCompletionRequest, UserRole } from '../types/api'

type AuthState = {
  user: AuthUser | null
  loading: boolean
  failed: boolean
  refresh: () => void
  endSession: () => void
  verifyViewer: () => Promise<boolean>
  imagesHidden: boolean
  login: (input: LoginRequest) => Promise<void>
  completeRegistration: (input: RegistrationCompletionRequest) => Promise<void>
  logout: () => Promise<void>
}

const sessionKey = ['auth', 'me']
const AuthContext = createContext<AuthState | null>(null)

export function dashboardPath(role: UserRole) {
  return role === 'ADMIN' ? '/admin' : '/account'
}

function sameViewer(a?: AuthUser | null, b?: AuthUser | null) {
  return a?.id === b?.id && a?.role === b?.role && a?.staffRole === b?.staffRole &&
    a?.emailVerifiedAt === b?.emailVerifiedAt
}

const privateRoots = new Set<unknown>([
  'admin', 'account', 'payment-status', 'sms', 'writing', 'account-security',
  messagesKey[0], notificationsKey[0], cartKey[0],
])

function discardViewer(client: QueryClient) {
  clearPrivateImages()
  window.dispatchEvent(new Event('staff-close'))
  // Removing a query also cancels its in-flight fetch before dropping the cache entry.
  client.removeQueries({ predicate: ({ queryKey }) => privateRoots.has(queryKey[0]) })
  client.getMutationCache().clear()
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const location = useLocation()
  const changes = useRef<BroadcastChannel | null>(null)
  const generation = useRef(0)
  const [imagesHidden, setImagesHidden] = useState(document.hidden)
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: async ({ signal }) => {
      const user = await getCurrentUser(signal)
      signal.throwIfAborted()
      const previous = client.getQueryData<AuthUser | null>(sessionKey)
      if (previous && !sameViewer(previous, user)) {
        generation.current++
        discardViewer(client)
      }
      return user
    },
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    networkMode: 'always',
  })

  const { refetch, data: viewer } = session
  const protectedArea = /^\/(admin|account)(\/|$)/.test(location.pathname)
  const checkSession = useCallback(async (fresh = false) => {
    const epoch = generation.current
    const result = await refetch({ cancelRefetch: fresh })
    return epoch === generation.current && result.isSuccess && !!viewer && sameViewer(viewer, result.data)
  }, [refetch, viewer])

  // Never authorize a preview with a probe started before the interaction.
  // Only the two halves of a comparison (same render turn) share the new probe.
  const previewCheck = useRef<Promise<boolean> | null>(null)
  const verifyViewer = useCallback(() => {
    if (!previewCheck.current) {
      previewCheck.current = checkSession(true)
      queueMicrotask(() => { previewCheck.current = null })
    }
    return previewCheck.current
  }, [checkSession])

  // Only completed local authentication operations announce a change. No echoes,
  // identifiers or credentials. A remote tab must read its own current cookie.
  const updateSession = useCallback((user: AuthUser | null) => {
    generation.current++
    void client.cancelQueries({ queryKey: sessionKey })
    discardViewer(client)
    client.setQueryData(sessionKey, user)
    changes.current?.postMessage('changed')
  }, [client])

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('vivaderma-session')
    changes.current = channel
    channel.onmessage = ({ data }) => {
      if (data !== 'changed') return
      generation.current++
      discardViewer(client)
      void client.resetQueries({ queryKey: sessionKey, exact: true })
    }
    return () => {
      channel.close()
      changes.current = null
    }
  }, [client])

  useEffect(() => {
    let disposed = false
    const hide = () => {
      generation.current++
      void client.cancelQueries({ queryKey: sessionKey })
      setImagesHidden(true)
      clearPrivateImages()
    }
    const check = () => {
      if (document.hidden) return
      const epoch = generation.current
      void checkSession().then(() => {
        if (!disposed && epoch === generation.current && !document.hidden) setImagesHidden(false)
      })
    }
    const visibility = () => document.hidden ? hide() : check()
    const restore = (event: PageTransitionEvent) => { if (event.persisted) check() }
    // GET /auth/me is read-only. Staff activity remains limited to trusted input.
    // Visible, online tabs normally detect revocation within 30 s + one request
    // (8 s timeout). Suspended tabs and outages have no hard deadline. Cleanup
    // cannot erase content already seen, captured or saved outside this page.
    const poll = viewer && protectedArea
      ? setInterval(check, 30_000) : undefined
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', restore)
    window.addEventListener('focus', check)
    window.addEventListener('session-check', check)
    document.addEventListener('visibilitychange', visibility)
    if (imagesHidden && !document.hidden) check()
    return () => {
      disposed = true
      clearInterval(poll)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('focus', check)
      window.removeEventListener('session-check', check)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [client, protectedArea, viewer, checkSession, imagesHidden])

  useEffect(() => () => { window.dispatchEvent(new Event('staff-close')) }, [location.key])

  return (
    <AuthContext.Provider value={{
      user: viewer ?? null,
      loading: session.isPending,
      // A connectivity failure blocks the gallery until rechecked. It does not
      // revoke the account or discard unsaved work in other authenticated forms.
      failed: session.isError && (!viewer || /\/photos\/?$/.test(location.pathname)),
      imagesHidden,
      verifyViewer,
      refresh: () => { void refetch() },
      endSession: () => updateSession(null),
      login: async (input) => { updateSession(await signIn(input)) },
      completeRegistration: async (input) => { updateSession(await completeRegistration(input)) },
      logout: async () => { await signOut(); updateSession(null) },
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
