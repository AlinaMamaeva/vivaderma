import { useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { useAuth } from '../context/AuthContext'

// An in-flight financial operation may finish on the server after the user
// leaves. Only its originating view can consume the result or redirect.
export function usePaymentActionScope(order?: string, accessVersion?: number) {
  const { key } = useLocation()
  const { sessionGeneration, credentialsCurrent } = useAuth()
  const scope = useRef<object | null>(null)
  useLayoutEffect(() => {
    scope.current = {}
    return () => { scope.current = null }
  }, [key, order, accessVersion])
  return () => {
    const current = scope.current
    const generation = sessionGeneration()
    const href = window.location.href
    const historyKey = window.history.state?.key
    return () => current !== null && scope.current === current &&
      generation === sessionGeneration() && credentialsCurrent() &&
      href === window.location.href && historyKey === window.history.state?.key
  }
}
