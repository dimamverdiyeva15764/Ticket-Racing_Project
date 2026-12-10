import { Link } from 'react-router-dom'
import { CATEGORIES } from '../api/types'
import { CATEGORY_LABELS } from '../lib/categories'
import { Logo } from './Logo'
import './Footer.css'

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__grid">
        <div className="site-footer__brand">
          <Logo inverted />
          <p className="site-footer__tagline">
            Live events, booked in seconds. Real-time seat maps, fair holds and instant confirmation.
          </p>
        </div>
        <nav aria-label="Browse">
          <h2 className="site-footer__heading">Browse</h2>
          <ul className="site-footer__links">
            <li>
              <Link to="/events">All events</Link>
            </li>
            {CATEGORIES.slice(0, 4).map((c) => (
              <li key={c}>
                <Link to={`/events?category=${c}`}>{CATEGORY_LABELS[c]}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Account">
          <h2 className="site-footer__heading">Your account</h2>
          <ul className="site-footer__links">
            <li>
              <Link to="/account?tab=bookings">My bookings</Link>
            </li>
            <li>
              <Link to="/account?tab=payments">Payment history</Link>
            </li>
            <li>
              <Link to="/organizer">Organizer console</Link>
            </li>
          </ul>
        </nav>
        <div>
          <h2 className="site-footer__heading">Payments</h2>
          <p className="site-footer__note">
            Payments run in test mode against a simulated provider. No real card data is ever collected.
          </p>
        </div>
      </div>
      <div className="container site-footer__bottom">
        <p>© {new Date().getFullYear()} TicketRace</p>
        <p>All times shown in your local time zone.</p>
      </div>
    </footer>
  )
}
