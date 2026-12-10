import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import type { Role } from '../api/types'
import { EmptyState } from '../components/StateViews'
import { loginPath, useAuth } from './AuthContext'

/** Renders children only for signed-in users; otherwise sends them to sign in. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const location = useLocation()
  if (!session) {
    return <Navigate to={loginPath(`${location.pathname}${location.search}`)} replace />
  }
  return <>{children}</>
}

const ROLE_COPY: Record<Role, { title: string; body: string }> = {
  buyer: {
    title: 'This page is for ticket buyers',
    body: 'You are signed in with an organizer account. Organizer accounts manage events and cannot buy tickets — sign in with a buyer account to book seats.',
  },
  organizer: {
    title: 'This page is for event organizers',
    body: 'You are signed in with a buyer account. Create an organizer account to publish events and track sales.',
  },
}

/** Renders children only for the given role; explains the restriction otherwise. */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session } = useAuth()
  const location = useLocation()
  if (!session) {
    return <Navigate to={loginPath(`${location.pathname}${location.search}`)} replace />
  }
  if (session.role !== role) {
    const copy = ROLE_COPY[role]
    return (
      <div className="container page">
        <EmptyState
          icon="lock"
          title={copy.title}
          action={
            <Link className="btn btn--primary" to={session.role === 'organizer' ? '/organizer' : '/events'}>
              {session.role === 'organizer' ? 'Go to Organizer console' : 'Browse events'}
            </Link>
          }
        >
          {copy.body}
        </EmptyState>
      </div>
    )
  }
  return <>{children}</>
}
