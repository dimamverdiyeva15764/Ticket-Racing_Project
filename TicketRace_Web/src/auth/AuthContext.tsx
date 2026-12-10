import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ApiError, authApi, setUnauthorizedHandler } from '../api/client'
import type { Role } from '../api/types'
import { useToast } from '../components/Toast'
import { sessionStore, type Session } from './session'

interface AuthApi {
  session: Session | null
  login: (username: string, password: string) => Promise<Session>
  register: (username: string, password: string, role: Role) => Promise<Session>
  logout: () => void
}

const AuthContext = createContext<AuthApi | null>(null)

/** Builds the login URL that brings the user back to where they were. */
export function loginPath(next: string, reason?: 'expired'): string {
  const params = new URLSearchParams()
  if (next && next !== '/' && !next.startsWith('/login') && !next.startsWith('/register')) {
    params.set('next', next)
  }
  if (reason) params.set('reason', reason)
  const query = params.toString()
  return query ? `/login?${query}` : '/login'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => sessionStore.get())
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const currentPath = `${location.pathname}${location.search}`

  useEffect(() => sessionStore.subscribe((next) => setSession(next)), [])

  // Any 401 TOKEN_EXPIRED / UNAUTHENTICATED from the API lands here.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      toast.warning('Please sign in again', 'Your session is no longer valid.')
      navigate(loginPath(currentPath, 'expired'), { replace: true })
    })
  }, [navigate, toast, currentPath])

  // Sign out automatically at the token's `exp`.
  useEffect(() => {
    if (!session) return
    const timer = window.setTimeout(() => {
      sessionStore.end('expired')
      toast.warning('Session expired', 'For your security you have been signed out.')
      navigate(loginPath(currentPath, 'expired'), { replace: true })
    }, Math.max(0, session.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [session, navigate, toast, currentPath])

  const login = useCallback(async (username: string, password: string) => {
    const { access_token } = await authApi.login(username, password)
    const started = sessionStore.start(access_token)
    if (!started) {
      throw new ApiError(0, 'INVALID_TOKEN', 'The server returned a token this app cannot read.')
    }
    return started
  }, [])

  const register = useCallback(
    async (username: string, password: string, role: Role) => {
      await authApi.register({ username, password, role })
      return login(username, password)
    },
    [login],
  )

  const logout = useCallback(() => {
    sessionStore.end('logout')
    toast.info('Signed out', 'See you at the next show.')
    navigate('/')
  }, [navigate, toast])

  const value = useMemo<AuthApi>(
    () => ({ session, login, register, logout }),
    [session, login, register, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthApi {
  const api = useContext(AuthContext)
  if (!api) throw new Error('useAuth must be used inside <AuthProvider>')
  return api
}
