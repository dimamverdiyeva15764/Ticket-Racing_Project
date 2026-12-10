import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { loginPath, useAuth } from '../auth/AuthContext'
import { Icon } from './Icon'
import { Logo } from './Logo'
import './Header.css'

function UserMenu() {
  const { session, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const location = useLocation()

  useEffect(() => setOpen(false), [location.pathname])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!session) return null
  const initial = session.username.charAt(0).toUpperCase()

  return (
    <div className="user-menu" ref={ref}>
      <button
        type="button"
        className="user-menu__trigger"
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="user-menu-panel"
        aria-label={`Account menu for ${session.username}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="user-menu__avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="user-menu__name">{session.username}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {open && (
        <div className="user-menu__panel" id="user-menu-panel">
          <div className="user-menu__identity">
            <p className="user-menu__identity-name">{session.username}</p>
            <p className="user-menu__identity-role">
              {session.role === 'organizer' ? 'Organizer account' : 'Buyer account'}
            </p>
          </div>
          <Link className="user-menu__item" to="/account">
            <Icon name="user" /> Account
          </Link>
          {session.role === 'buyer' ? (
            <>
              <Link className="user-menu__item" to="/account?tab=bookings">
                <Icon name="ticket" /> My bookings
              </Link>
              <Link className="user-menu__item" to="/account?tab=payments">
                <Icon name="credit-card" /> Payment history
              </Link>
            </>
          ) : (
            <Link className="user-menu__item" to="/organizer">
              <Icon name="briefcase" /> Organizer console
            </Link>
          )}
          <button type="button" className="user-menu__item user-menu__item--danger" onClick={logout}>
            <Icon name="log-out" /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}

export function Header() {
  const { session } = useAuth()
  const [navOpen, setNavOpen] = useState(false)
  const location = useLocation()

  useEffect(() => setNavOpen(false), [location.pathname, location.search])

  const navClass = ({ isActive }: { isActive: boolean }) =>
    isActive ? 'site-nav__link site-nav__link--active' : 'site-nav__link'

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Logo />
        <button
          type="button"
          className="site-header__toggle"
          aria-expanded={navOpen}
          aria-controls="site-nav"
          onClick={() => setNavOpen((o) => !o)}
        >
          <Icon name={navOpen ? 'x' : 'menu'} size={22} />
          <span className="visually-hidden">{navOpen ? 'Close menu' : 'Open menu'}</span>
        </button>
        <nav id="site-nav" className={navOpen ? 'site-nav site-nav--open' : 'site-nav'} aria-label="Main">
          <ul className="site-nav__list">
            <li>
              <NavLink to="/events" className={navClass}>
                Events
              </NavLink>
            </li>
            {session?.role === 'buyer' && (
              <li>
                <NavLink to="/account?tab=bookings" className={navClass} end>
                  My bookings
                </NavLink>
              </li>
            )}
            {session?.role === 'organizer' && (
              <li>
                <NavLink to="/organizer" className={navClass}>
                  Organizer
                </NavLink>
              </li>
            )}
          </ul>
          <div className="site-nav__actions">
            {session ? (
              <UserMenu />
            ) : (
              <>
                <Link to={loginPath(`${location.pathname}${location.search}`)} className="btn btn--ghost">
                  Sign in
                </Link>
                <Link to="/register" className="btn btn--primary">
                  Create account
                </Link>
              </>
            )}
          </div>
        </nav>
      </div>
    </header>
  )
}
