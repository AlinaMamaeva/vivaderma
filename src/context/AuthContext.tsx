import { matchRoutes, useLocation, useNavigationType } from 'react-router'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { getCurrentUser, completeRegistration, signIn, signOut } from '../services/api/auth'
import { clearPrivateImages } from '../services/privateImages'
import { cartKey } from '../services/api/cart'
import { messagesKey, notificationsKey } from '../services/api/messaging'
import { clearGuestOrderCodes, pruneGuestOrderCodes } from '../services/guestOrderAccess'
import type { AuthUser, LoginRequest, RegistrationCompletionRequest, UserRole } from '../types/api'

type AuthState = {
  user: AuthUser | null
  loading: boolean
  failed: boolean
  refresh: () => void
  endSession: () => void
  verifyViewer: () => Promise<boolean>
  sessionGeneration: () => number
  credentialEpoch: number
  credentialsCurrent: () => boolean
  imagesHidden: boolean
  login: (input: LoginRequest) => Promise<void>
  completeRegistration: (input: RegistrationCompletionRequest) => Promise<void>
  logout: () => Promise<void>
}

const sessionKey = ['auth', 'me']
// Use the same case-insensitive, decoded path matching as the rendered Routes.
const sensitiveRoutes = [
  { path: '/account/photos', id: 'patient-gallery' },
  { path: '/admin/patients/:id/photos', id: 'admin-gallery' },
  { path: '/account/*', id: 'account' },
  { path: '/admin/*', id: 'admin' },
  ...['cart', 'checkout', 'login', 'register', 'complete-registration', 'forgot-password',
    'reset-password', 'verify-email', 'accept-invitation', 'book-appointment', 'contact']
    .map(path => ({ path: `/${path}/*`, id: path })),
]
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
  const navigationType = useNavigationType()
  const previousLocation = useRef(location.key)
  const changes = useRef<BroadcastChannel | null>(null)
  const generation = useRef(0)
  const credentialVersion = useRef(0)
  const [credentialEpoch, setCredentialEpoch] = useState(0)
  const invalidateCredentials = useCallback(() => {
    generation.current++
    setCredentialEpoch(++credentialVersion.current)
    clearGuestOrderCodes()
    discardViewer(client)
  }, [client])
  const [imagesHidden, setImagesHidden] = useState(document.hidden)
  const [restoring, setRestoring] = useState<'idle' | 'checking' | 'failed'>('idle')
  const restoringPage = useRef(false)
  const restoreAttempt = useRef(0)
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: async ({ signal }) => {
      const user = await getCurrentUser(signal)
      signal.throwIfAborted()
      const previous = client.getQueryData<AuthUser | null>(sessionKey)
      if (previous !== undefined && !sameViewer(previous, user)) {
        invalidateCredentials()
      }
      return user
    },
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    networkMode: 'always',
  })

  const { refetch, data: viewer } = session
  const route = matchRoutes(sensitiveRoutes, location)?.[0]?.route.id
  const gallery = route === 'patient-gallery' || route === 'admin-gallery'
  const protectedArea = gallery || route === 'account' || route === 'admin'
  const sensitiveArea = route !== undefined
  const historyRestorePending = previousLocation.current !== location.key && navigationType === 'POP' && sensitiveArea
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

  const restoreSession = useCallback(async () => {
    const attempt = ++restoreAttempt.current
    setRestoring('checking')
    pruneGuestOrderCodes()
    const result = await refetch({ cancelRefetch: true })
    if (attempt !== restoreAttempt.current) return
    if (!result.isSuccess) { setRestoring('failed'); return }
    if (document.hidden) return
    restoringPage.current = false
    setImagesHidden(false)
    setRestoring('idle')
  }, [refetch])

  useLayoutEffect(() => {
    const changed = previousLocation.current !== location.key
    previousLocation.current = location.key
    // Same-document history navigation has no pagehide/pageshow event. Gate
    // sensitive destinations before paint and re-read the server session.
    if (!changed || navigationType !== 'POP' || !sensitiveArea) return
    restoringPage.current = true
    generation.current++
    discardViewer(client)
    setImagesHidden(true)
    setRestoring('checking')
    void restoreSession()
  }, [location.key, navigationType, sensitiveArea, client, restoreSession])

  // Only completed local authentication operations announce a change. No echoes,
  // identifiers or credentials. A remote tab must read its own current cookie.
  const updateSession = useCallback((user: AuthUser | null) => {
    void client.cancelQueries({ queryKey: sessionKey })
    invalidateCredentials()
    client.setQueryData(sessionKey, user)
    if (restoringPage.current) void restoreSession()
    changes.current?.postMessage('changed')
  }, [client, invalidateCredentials, restoreSession])

  useEffect(() => {
    pruneGuestOrderCodes()
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('vivaderma-session')
    changes.current = channel
    channel.onmessage = ({ data }) => {
      if (data !== 'changed') return
      flushSync(() => {
        invalidateCredentials()
        void client.resetQueries({ queryKey: sessionKey, exact: true })
        if (restoringPage.current) void restoreSession()
      })
    }
    return () => {
      channel.close()
      changes.current = null
    }
  }, [client, invalidateCredentials, restoreSession])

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
      if (restoringPage.current) { void restoreSession(); return }
      pruneGuestOrderCodes()
      const epoch = generation.current
      void checkSession().then(() => {
        if (!disposed && epoch === generation.current && !document.hidden) setImagesHidden(false)
      })
    }
    const visibility = () => document.hidden ? hide() : check()
    const suspendPage = () => {
      if (!viewer && !sensitiveArea) { hide(); return }
      restoringPage.current = true
      restoreAttempt.current++
      // A history snapshot must not contain the private route's usable DOM.
      // Commit the gate synchronously before the browser freezes the document.
      flushSync(() => {
        hide()
        discardViewer(client)
        setRestoring('checking')
      })
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && !restoringPage.current) suspendPage()
      if (restoringPage.current) void restoreSession()
      else if (event.persisted) check()
    }
    // GET /auth/me is read-only. Staff activity remains limited to trusted input.
    // Visible, online tabs normally detect revocation within 30 s + one request
    // (8 s timeout). Suspended tabs and outages have no hard deadline. Cleanup
    // cannot erase content already seen, captured or saved outside this page.
    const poll = viewer && protectedArea
      ? setInterval(check, 30_000) : undefined
    window.addEventListener('pagehide', suspendPage)
    window.addEventListener('pageshow', restore)
    window.addEventListener('focus', check)
    window.addEventListener('session-check', check)
    document.addEventListener('visibilitychange', visibility)
    if (imagesHidden && !document.hidden && !restoringPage.current) check()
    return () => {
      disposed = true
      clearInterval(poll)
      window.removeEventListener('pagehide', suspendPage)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('focus', check)
      window.removeEventListener('session-check', check)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [client, protectedArea, sensitiveArea, viewer, checkSession, imagesHidden, restoreSession])

  useEffect(() => () => { window.dispatchEvent(new Event('staff-close')) }, [location.key])

  if (restoring !== 'idle' || historyRestorePending) return <main>
    {restoring === 'checking' || historyRestorePending ? <p role="status">Checking your session…</p> : <>
      <p role="alert">We could not check your session.</p>
      <button type="button" onClick={() => void restoreSession()}>Try again</button>
    </>}
  </main>

  return (
    <AuthContext.Provider value={{
      user: viewer ?? null,
      loading: session.isPending,
      // A connectivity failure blocks the gallery until rechecked. It does not
      // revoke the account or discard unsaved work in other authenticated forms.
      failed: session.isError && (!viewer || gallery),
      imagesHidden,
      verifyViewer,
      sessionGeneration: () => generation.current,
      credentialEpoch,
      credentialsCurrent: () => credentialVersion.current === credentialEpoch,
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
