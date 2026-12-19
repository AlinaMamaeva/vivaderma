const prefix = 'vivaderma:guest-order:'
const lifetimeMs = 24 * 60 * 60_000
const orderId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const accessCode = /^[a-f0-9]{64}$/

export type GuestOrderAccess = { code: string; expiresAt: number }

export function clearGuestOrderCode(id: string) {
  try { sessionStorage.removeItem(prefix + id) } catch { /* Storage may be unavailable. */ }
}

export function readGuestOrderAccess(id: string): GuestOrderAccess | undefined {
  try {
    const raw = sessionStorage.getItem(prefix + id)
    if (!raw) return
    const entry = JSON.parse(raw) as GuestOrderAccess
    const now = Date.now()
    if (orderId.test(id) && typeof entry?.code === 'string' && accessCode.test(entry.code) &&
        Number.isFinite(entry.expiresAt) && entry.expiresAt > now && entry.expiresAt <= now + lifetimeMs) return entry
  } catch { /* Legacy raw codes have no reliable age and must be discarded. */ }
  clearGuestOrderCode(id)
}

export function saveGuestOrderCode(id: string, code?: string): GuestOrderAccess | undefined {
  if (!orderId.test(id) || !code || !accessCode.test(code)) return
  pruneGuestOrderCodes()
  const current = readGuestOrderAccess(id)
  const entry = current?.code === code ? current : { code, expiresAt: Date.now() + lifetimeMs }
  try { sessionStorage.setItem(prefix + id, JSON.stringify(entry)) } catch { /* The cart cookie or a manually entered code still authorizes recovery. */ }
  return entry
}

export function pruneGuestOrderCodes() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(prefix)) readGuestOrderAccess(key.slice(prefix.length))
    }
  } catch { /* Storage may be unavailable. */ }
}

export function clearGuestOrderCodes() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key)
    }
  } catch { /* Storage may be unavailable. */ }
}
