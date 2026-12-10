import type { Role } from '../api/types'

/**
 * Session storage. Only the raw access token is persisted; username, role and
 * expiry are decoded from the JWT payload for display and routing. The payload
 * is never trusted for security — the backend enforces every permission.
 */

const STORAGE_KEY = 'ticketrace.access_token'

export interface Session {
  token: string
  username: string
  role: Role
  /** Expiry as epoch milliseconds. */
  expiresAt: number
}

export type SessionEndReason = 'logout' | 'expired' | 'unauthorized'

type Listener = (session: Session | null, reason?: SessionEndReason) => void

interface JwtPayload {
  sub?: unknown
  role?: unknown
  exp?: unknown
}

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export function sessionFromToken(token: string): Session | null {
  const payloadSegment = token.split('.')[1]
  if (!payloadSegment) return null
  try {
    const payload = JSON.parse(decodeBase64Url(payloadSegment)) as JwtPayload
    const { sub, role, exp } = payload
    if (typeof sub !== 'string' || typeof exp !== 'number') return null
    if (role !== 'buyer' && role !== 'organizer') return null
    const expiresAt = exp * 1000
    if (expiresAt <= Date.now()) return null
    return { token, username: sub, role, expiresAt }
  } catch {
    return null
  }
}

function readStored(): Session | null {
  try {
    const token = localStorage.getItem(STORAGE_KEY)
    if (!token) return null
    const session = sessionFromToken(token)
    if (!session) localStorage.removeItem(STORAGE_KEY)
    return session
  } catch {
    return null
  }
}

let current: Session | null = readStored()
const listeners = new Set<Listener>()

function emit(reason?: SessionEndReason) {
  for (const listener of listeners) listener(current, reason)
}

export const sessionStore = {
  get(): Session | null {
    if (current && current.expiresAt <= Date.now()) {
      sessionStore.end('expired')
    }
    return current
  },

  /** Stores a freshly issued token. Returns null if the token is unusable. */
  start(token: string): Session | null {
    const session = sessionFromToken(token)
    if (!session) return null
    current = session
    try {
      localStorage.setItem(STORAGE_KEY, token)
    } catch {
      // Storage unavailable (private mode quota) — the session still works for this tab.
    }
    emit()
    return session
  },

  end(reason: SessionEndReason) {
    if (!current) return
    current = null
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Nothing to clean up if storage is unavailable.
    }
    emit(reason)
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

// Keep tabs in sync: signing out in one tab signs out everywhere.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return
    const next = readStored()
    const hadSession = current !== null
    current = next
    emit(!next && hadSession ? 'logout' : undefined)
  })
}
