import { useId } from 'react'
import { Link } from 'react-router-dom'
import './Logo.css'

export function LogoMark({ size = 32 }: { size?: number }) {
  const gradientId = `logo-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#3730a3" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${gradientId})`} />
      <path d="M8 10h16v4a2 2 0 0 0 0 4v4H8v-4a2 2 0 0 0 0-4z" fill="#fff" />
      <path d="M13 13h6l-3.2 3.2H19L13 21l1.8-3.6H13z" fill="#f97316" />
    </svg>
  )
}

export function Logo({ inverted = false }: { inverted?: boolean }) {
  return (
    <Link to="/" className={inverted ? 'logo logo--inverted' : 'logo'} aria-label="TicketRace home">
      <LogoMark />
      <span className="logo__wordmark" aria-hidden="true">
        Ticket<span className="logo__accent">Race</span>
      </span>
    </Link>
  )
}
