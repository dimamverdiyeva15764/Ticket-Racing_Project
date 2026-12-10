import type { CSSProperties, ReactNode } from 'react'
import { describeError } from '../lib/errors'
import { Icon, type IconName } from './Icon'
import './StateViews.css'

export function Spinner({ label = 'Loading', size = 'md' }: { label?: string; size?: 'sm' | 'md' }) {
  return (
    <span className={`spinner spinner--${size}`} role="status">
      <span className="visually-hidden">{label}</span>
    </span>
  )
}

export function Skeleton({
  width,
  height = '1rem',
  radius,
  className,
}: {
  width?: string
  height?: string
  radius?: string
  className?: string
}) {
  const style: CSSProperties = { width, height, borderRadius: radius }
  return <span className={className ? `skeleton ${className}` : 'skeleton'} style={style} aria-hidden="true" />
}

/** Wraps skeleton placeholders and announces the loading state once. */
export function LoadingRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div aria-busy="true">
      <span className="visually-hidden" role="status">
        {label}
      </span>
      {children}
    </div>
  )
}

interface EmptyStateProps {
  icon?: IconName
  title: string
  children?: ReactNode
  action?: ReactNode
  compact?: boolean
}

export function EmptyState({ icon = 'ticket', title, children, action, compact }: EmptyStateProps) {
  return (
    <div className={compact ? 'state state--compact' : 'state'}>
      <span className="state__icon">
        <Icon name={icon} size={compact ? 22 : 28} />
      </span>
      <h2 className="state__title">{title}</h2>
      {children && <p className="state__body">{children}</p>}
      {action && <div className="state__action">{action}</div>}
    </div>
  )
}

export function ErrorState({
  error,
  title = 'We could not load this',
  onRetry,
  compact,
}: {
  error: unknown
  title?: string
  onRetry?: () => void
  compact?: boolean
}) {
  return (
    <div className={compact ? 'state state--error state--compact' : 'state state--error'} role="alert">
      <span className="state__icon">
        <Icon name="alert-circle" size={compact ? 22 : 28} />
      </span>
      <h2 className="state__title">{title}</h2>
      <p className="state__body">{describeError(error)}</p>
      {onRetry && (
        <div className="state__action">
          <button type="button" className="btn btn--secondary" onClick={onRetry}>
            <Icon name="refresh" /> Try again
          </button>
        </div>
      )}
    </div>
  )
}

/** Honest note for features the backend does not offer. */
export function NotSupported({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="not-supported">
      <Icon name="info" className="not-supported__icon" />
      <div>
        <p className="not-supported__title">{title}</p>
        <p className="not-supported__body">{children}</p>
      </div>
    </aside>
  )
}
