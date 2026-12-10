import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { eventsApi } from '../../api/client'
import { CATEGORIES, type TicketEvent } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { AvailabilityBar } from '../../components/AvailabilityBar'
import { EventArt } from '../../components/EventArt'
import { EventCard, EventCardSkeleton } from '../../components/EventCard'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, Skeleton } from '../../components/StateViews'
import { categoryLabel, CATEGORY_LABELS } from '../../lib/categories'
import { byStartsAt, inventoryOf, isPast, lowestPrice } from '../../lib/events'
import { formatDateTime, formatMoney, pluralize } from '../../lib/format'
import { useDocumentTitle } from '../../lib/hooks'
import { useAsync } from '../../lib/useAsync'
import './HomePage.css'

const FEATURED_COUNT = 3
const UPCOMING_COUNT = 8

export function HomePage() {
  useDocumentTitle('')
  const navigate = useNavigate()
  const { session } = useAuth()
  const [query, setQuery] = useState('')
  const { data, error, loading, reload } = useAsync((signal) => eventsApi.list(signal), [])

  const { featured, upcoming, upcomingTotal } = useMemo(() => {
    const now = Date.now()
    const future = (data ?? []).filter((e) => !isPast(e, now)).sort(byStartsAt)
    const featuredList = future.filter((e) => inventoryOf(e).available > 0).slice(0, FEATURED_COUNT)
    const featuredIds = new Set(featuredList.map((e) => e.event_id))
    return {
      featured: featuredList,
      upcoming: future.filter((e) => !featuredIds.has(e.event_id)).slice(0, UPCOMING_COUNT),
      upcomingTotal: future.length,
    }
  }, [data])

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    navigate(q ? `/events?q=${encodeURIComponent(q)}` : '/events')
  }

  return (
    <>
      <section className="home-hero">
        <div className="container home-hero__inner">
          <p className="home-hero__eyebrow">
            <Icon name="sparkles" size={16} /> Real-time seat maps · fair 2-minute holds
          </p>
          <h1 className="home-hero__title">
            Live events, <span className="home-hero__highlight">booked in seconds.</span>
          </h1>
          <p className="home-hero__lead">
            Pick your exact seat, hold it while you pay, and get your confirmation instantly. No queues, no
            surprises.
          </p>
          <form className="home-search" role="search" onSubmit={onSearch}>
            <label htmlFor="home-search" className="visually-hidden">
              Search events
            </label>
            <Icon name="search" size={20} className="home-search__icon" />
            <input
              id="home-search"
              className="home-search__input"
              type="search"
              placeholder="Search events, artists or venues"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className="btn btn--accent btn--lg home-search__button">
              Search
            </button>
          </form>
          <nav className="home-hero__chips" aria-label="Browse by category">
            {CATEGORIES.map((c) => (
              <Link key={c} to={`/events?category=${c}`} className="home-chip">
                {CATEGORY_LABELS[c]}
              </Link>
            ))}
          </nav>
        </div>
      </section>

      <div className="container home-sections">
        <section aria-labelledby="featured-heading">
          <div className="home-section__head">
            <div>
              <h2 id="featured-heading" className="home-section__title">
                Featured — happening soon
              </h2>
              <p className="muted">The next events that still have seats available.</p>
            </div>
            <Link to="/events?available=1" className="home-section__link">
              See all available <Icon name="arrow-right" size={16} />
            </Link>
          </div>
          {loading && !data ? (
            <LoadingRegion label="Loading featured events">
              <div className="featured-grid">
                {Array.from({ length: FEATURED_COUNT }, (_, i) => (
                  <Skeleton key={i} height="300px" radius="var(--radius-xl)" />
                ))}
              </div>
            </LoadingRegion>
          ) : !data ? (
            <ErrorState error={error} title="We could not load events" onRetry={() => reload()} />
          ) : featured.length === 0 ? (
            <EmptyState
              icon="calendar"
              title="No upcoming events with seats right now"
              action={
                session?.role === 'organizer' ? (
                  <Link to="/organizer?tab=create" className="btn btn--primary">
                    Create an event
                  </Link>
                ) : (
                  <Link to="/events?past=1" className="btn btn--secondary">
                    Browse all events
                  </Link>
                )
              }
            >
              Check back soon — new events are published by organizers all the time.
            </EmptyState>
          ) : (
            <div className="featured-grid">
              {featured.map((e) => (
                <FeaturedCard key={e.event_id} event={e} />
              ))}
            </div>
          )}
        </section>

        {data && upcoming.length > 0 && (
          <section aria-labelledby="upcoming-heading">
            <div className="home-section__head">
              <div>
                <h2 id="upcoming-heading" className="home-section__title">
                  Upcoming events
                </h2>
                <p className="muted">{pluralize(upcomingTotal, 'upcoming event')} on TicketRace.</p>
              </div>
              <Link to="/events" className="home-section__link">
                View all events <Icon name="arrow-right" size={16} />
              </Link>
            </div>
            <div className="grid-cards">
              {upcoming.map((e) => (
                <EventCard key={e.event_id} event={e} />
              ))}
            </div>
          </section>
        )}
        {loading && !data && (
          <LoadingRegion label="Loading upcoming events">
            <div className="grid-cards">
              {Array.from({ length: 4 }, (_, i) => (
                <EventCardSkeleton key={i} />
              ))}
            </div>
          </LoadingRegion>
        )}

        <section className="how" aria-labelledby="how-heading">
          <h2 id="how-heading" className="home-section__title">
            How TicketRace works
          </h2>
          <ol className="how__steps">
            <li className="how__step">
              <span className="how__icon">
                <Icon name="ticket" size={22} />
              </span>
              <h3>Pick your seats</h3>
              <p>Choose exact seats on the live seat map, or let us find the best available ones.</p>
            </li>
            <li className="how__step">
              <span className="how__icon">
                <Icon name="clock" size={22} />
              </span>
              <h3>We hold them for you</h3>
              <p>Your seats are reserved for 2 minutes — nobody else can take them while you pay.</p>
            </li>
            <li className="how__step">
              <span className="how__icon">
                <Icon name="check-circle" size={22} />
              </span>
              <h3>Pay and you are in</h3>
              <p>Confirmation arrives instantly, with every booking listed in your account.</p>
            </li>
          </ol>
        </section>

        {!session && (
          <section className="cta-band" aria-labelledby="cta-heading">
            <div>
              <h2 id="cta-heading">Ready for your next night out?</h2>
              <p>Create a free account to book seats, or sign up as an organizer to sell tickets.</p>
            </div>
            <div className="cta-band__actions">
              <Link to="/register" className="btn btn--accent btn--lg">
                Create account
              </Link>
              <Link to="/login" className="btn btn--lg cta-band__secondary">
                Sign in
              </Link>
            </div>
          </section>
        )}
        {session?.role === 'organizer' && (
          <section className="cta-band" aria-labelledby="cta-org-heading">
            <div>
              <h2 id="cta-org-heading">Selling tickets?</h2>
              <p>Publish an event with up to 20 sections and follow sales live in your console.</p>
            </div>
            <div className="cta-band__actions">
              <Link to="/organizer?tab=create" className="btn btn--accent btn--lg">
                <Icon name="plus" /> Create event
              </Link>
            </div>
          </section>
        )}
      </div>
    </>
  )
}

function FeaturedCard({ event }: { event: TicketEvent }) {
  const inventory = inventoryOf(event)
  const price = lowestPrice(event)
  return (
    <article className="featured-card">
      <EventArt category={event.category} imageUrl={event.image_url} size="hero" />
      <div className="featured-card__shade" />
      <div className="featured-card__content">
        <span className="badge featured-card__badge">{categoryLabel(event.category)}</span>
        <h3 className="featured-card__title">
          <Link to={`/events/${event.event_id}`} className="featured-card__link">
            {event.name}
          </Link>
        </h3>
        <p className="featured-card__meta">
          <time dateTime={event.starts_at}>{formatDateTime(event.starts_at)}</time>
          {event.venue ? ` · ${event.venue}` : ''}
        </p>
        <div className="featured-card__footer">
          <AvailabilityBar available={inventory.available} total={inventory.total} compact />
          {price !== null && <span className="featured-card__price">from {formatMoney(price, true)}</span>}
        </div>
      </div>
    </article>
  )
}
