import type { ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import { LogoMark } from '../../components/Logo'
import './AuthPages.css'

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth__brand" aria-hidden="true">
        <LogoMark size={48} />
        <p className="auth__brand-title">Your seat is waiting.</p>
        <ul className="auth__perks">
          <li>
            <Icon name="ticket" /> Choose exact seats on a live map
          </li>
          <li>
            <Icon name="clock" /> Seats held for you while you pay
          </li>
          <li>
            <Icon name="shield" /> Instant booking confirmation
          </li>
        </ul>
      </aside>
      <div className="auth__panel">
        <div className="auth__form-wrap">
          <h1 className="auth__title">{title}</h1>
          <p className="auth__subtitle">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  )
}

/** Only allow same-site relative redirects after sign in. */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null
  if (next.startsWith('/login') || next.startsWith('/register')) return null
  return next
}
