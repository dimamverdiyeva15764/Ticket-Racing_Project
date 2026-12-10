import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'
import { formatCountdown, formatShortDateTime } from '../../lib/format'
import { useDocumentTitle, useNow } from '../../lib/hooks'
import { BookingsTab } from './BookingsTab'
import { PaymentsTab } from './PaymentsTab'
import './AccountPage.css'

type Tab = 'bookings' | 'payments'

export function AccountPage() {
  useDocumentTitle('Account')
  const { session, logout } = useAuth()
  const [params, setParams] = useSearchParams()
  const now = useNow(1000)
  if (!session) return null

  const tab: Tab = params.get('tab') === 'payments' ? 'payments' : 'bookings'
  const isBuyer = session.role === 'buyer'
  const selectTab = (next: Tab) => setParams({ tab: next }, { replace: true })

  return (
    <div className="container page">
      <section className="profile card">
        <span className="profile__avatar" aria-hidden="true">
          {session.username.charAt(0).toUpperCase()}
        </span>
        <div className="profile__info">
          <h1 className="profile__name">{session.username}</h1>
          <p className="profile__meta">
            <span className={isBuyer ? 'badge badge--brand' : 'badge badge--accent'}>
              {isBuyer ? 'Buyer' : 'Organizer'}
            </span>
            <span className="muted">
              Session expires {formatShortDateTime(new Date(session.expiresAt).toISOString())} (in{' '}
              <span className="tabular">{formatCountdown(session.expiresAt - now)}</span>)
            </span>
          </p>
        </div>
        <button type="button" className="btn btn--secondary" onClick={logout}>
          <Icon name="log-out" /> Sign out
        </button>
      </section>

      {isBuyer ? (
        <>
          <div className="tabs" role="tablist" aria-label="Account sections">
            <button
              type="button"
              role="tab"
              id="tab-bookings"
              aria-selected={tab === 'bookings'}
              aria-controls="panel-bookings"
              className="tabs__tab"
              onClick={() => selectTab('bookings')}
            >
              <Icon name="ticket" /> My bookings
            </button>
            <button
              type="button"
              role="tab"
              id="tab-payments"
              aria-selected={tab === 'payments'}
              aria-controls="panel-payments"
              className="tabs__tab"
              onClick={() => selectTab('payments')}
            >
              <Icon name="credit-card" /> Payment history
            </button>
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === 'bookings' ? <BookingsTab /> : <PaymentsTab />}
          </div>
        </>
      ) : (
        <section className="card card__body account-organizer">
          <h2 className="section-title">Organizer account</h2>
          <p className="muted">
            Organizer accounts publish events and follow ticket sales. Bookings and payments belong to buyer
            accounts, so they are not shown here.
          </p>
          <Link to="/organizer" className="btn btn--primary">
            <Icon name="briefcase" /> Open Organizer console
          </Link>
        </section>
      )}
    </div>
  )
}
