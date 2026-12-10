import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { eventsApi, isApiError } from '../../api/client'
import type { Section, TicketEvent } from '../../api/types'
import { loginPath, useAuth } from '../../auth/AuthContext'
import { AvailabilityBar } from '../../components/AvailabilityBar'
import { EventArt } from '../../components/EventArt'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, NotSupported, Skeleton } from '../../components/StateViews'
import { useToast } from '../../components/Toast'
import { categoryLabel } from '../../lib/categories'
import { inventoryOf, isPast, salesOpen } from '../../lib/events'
import { formatDate, formatDateTime, formatMoney, formatTime } from '../../lib/format'
import { useDocumentTitle, useInterval } from '../../lib/hooks'
import { useAsync, type AsyncState } from '../../lib/useAsync'
import { SeatPicker } from './SeatPicker'
import './EventDetailsPage.css'

const EVENT_REFRESH_MS = 15_000

export function EventDetailsPage() {
  const { eventId = '' } = useParams()
  const eventState = useAsync((signal) => eventsApi.get(eventId, signal), [eventId])
  const { data: event, error, loading, reload } = eventState
  useDocumentTitle(event ? event.name : null)
  useInterval(() => reload(true), event ? EVENT_REFRESH_MS : null)

  if (loading && !event) return <EventDetailsSkeleton />
  if (!event) {
    if (isApiError(error, 'NOT_FOUND') || (isApiError(error) && error.status === 404)) {
      return (
        <div className="container page">
          <EmptyState
            icon="search"
            title="Event not found"
            action={
              <Link to="/events" className="btn btn--primary">
                Browse all events
              </Link>
            }
          >
            This event does not exist or the link is incomplete.
          </EmptyState>
        </div>
      )
    }
    return (
      <div className="container page">
        <ErrorState error={error} title="We could not load this event" onRetry={() => reload()} />
      </div>
    )
  }

  return <EventDetails event={event} eventState={eventState} />
}

function EventDetails({ event, eventState }: { event: TicketEvent; eventState: AsyncState<TicketEvent> }) {
  const inventory = inventoryOf(event)
  const past = isPast(event)
  const open = salesOpen(event)

  return (
    <>
      <section className="event-hero">
        <EventArt category={event.category} imageUrl={event.image_url} size="hero" />
        <div className="event-hero__overlay" />
        <div className="container event-hero__content">
          <nav aria-label="Breadcrumb" className="event-hero__crumbs">
            <Link to="/events">Events</Link>
            <Icon name="chevron-right" size={14} />
            <span aria-current="page">{event.name}</span>
          </nav>
          <span className="badge event-hero__badge">{categoryLabel(event.category)}</span>
          <h1 className="event-hero__title">{event.name}</h1>
          <ul className="event-hero__facts">
            <li>
              <Icon name="calendar" />
              <time dateTime={event.starts_at}>
                {formatDate(event.starts_at)} · {formatTime(event.starts_at)}
              </time>
            </li>
            <li>
              <Icon name="map-pin" />
              {event.venue ?? 'Venue to be announced'}
            </li>
            <li>
              <Icon name="user" />
              Presented by {event.created_by}
            </li>
          </ul>
        </div>
      </section>

      <div className="container page event-layout">
        <div className="event-layout__main">
          {past && (
            <p className="notice notice--warning">
              <Icon name="info" /> This event has already taken place. Tickets are no longer on sale.
            </p>
          )}
          {!past && !open && (
            <p className="notice">
              <Icon name="clock" /> Ticket sales open on {formatDateTime(event.sale_opens_at)}.
            </p>
          )}

          <section className="card card__body" aria-labelledby="about-heading">
            <h2 id="about-heading" className="section-title">
              About this event
            </h2>
            <p className="event-description">
              {event.description?.trim() || 'The organizer has not added a description yet.'}
            </p>
            <dl className="event-facts">
              <div>
                <dt>Starts</dt>
                <dd>{formatDateTime(event.starts_at)}</dd>
              </div>
              <div>
                <dt>Sales open</dt>
                <dd>{formatDateTime(event.sale_opens_at)}</dd>
              </div>
              <div>
                <dt>Capacity</dt>
                <dd>{inventory.total} seats</dd>
              </div>
            </dl>
          </section>

          <SectionsTable sections={event.sections} refreshError={eventState.error} />

          {past ? null : <SeatPickerGate event={event} onReserved={() => eventState.reload(true)} />}
        </div>
      </div>
    </>
  )
}

function SectionsTable({ sections, refreshError }: { sections: Section[]; refreshError: unknown }) {
  return (
    <section className="card" aria-labelledby="sections-heading">
      <div className="card__header">
        <h2 id="sections-heading" className="card__title">
          Sections & prices
        </h2>
        <span className="muted live-dot">Live availability</span>
      </div>
      {refreshError ? (
        <p className="notice notice--warning event-sections__stale">
          <Icon name="alert-triangle" /> Live counts could not be refreshed. Showing the last known numbers.
        </p>
      ) : null}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col" className="num">
                Price
              </th>
              <th scope="col">Availability</th>
              <th scope="col" className="num">
                Remaining
              </th>
              <th scope="col" className="num">
                Held
              </th>
              <th scope="col" className="num">
                Sold
              </th>
            </tr>
          </thead>
          <tbody>
            {sections.map((s) => (
              <tr key={s.section}>
                <th scope="row">Section {s.section}</th>
                <td className="num">{formatMoney(s.price_cents)}</td>
                <td className="event-sections__bar">
                  <AvailabilityBar available={s.available} total={s.seat_count} compact />
                </td>
                <td className="num">{s.available}</td>
                <td className="num">{s.held}</td>
                <td className="num">{s.sold}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** Decides who may pick seats: buyers book, everyone else gets an honest explanation. */
function SeatPickerGate({ event, onReserved }: { event: TicketEvent; onReserved: () => void }) {
  const { session } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const toast = useToast()
  const routeState = location.state as { notice?: string } | null
  const [notice] = useState(routeState?.notice ?? null)

  useEffect(() => {
    if (routeState?.notice) navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
  }, [routeState, navigate, location.pathname, location.search])

  const salesNotOpen = !salesOpen(event)

  return (
    <section className="card" aria-labelledby="seats-heading">
      <div className="card__header">
        <h2 id="seats-heading" className="card__title">
          Choose your seats
        </h2>
      </div>
      <div className="card__body">
        {notice && (
          <p className="notice notice--warning seat-picker__notice">
            <Icon name="info" /> {notice}
          </p>
        )}
        <SeatPicker
          event={event}
          canReserve={session?.role === 'buyer' && !salesNotOpen}
          blockedReason={
            salesNotOpen ? (
              <p className="notice">
                <Icon name="clock" /> Seats can be reserved from {formatDateTime(event.sale_opens_at)}.
              </p>
            ) : !session ? (
              <div className="seat-picker__signin">
                <p>Sign in with a buyer account to reserve seats.</p>
                <Link to={loginPath(`${location.pathname}${location.search}`)} className="btn btn--primary btn--block">
                  Sign in to reserve
                </Link>
                <Link to="/register" className="btn btn--ghost btn--block">
                  New here? Create an account
                </Link>
              </div>
            ) : session.role !== 'buyer' ? (
              <NotSupported title="Organizer accounts can't buy tickets">
                Ticket purchases need a buyer account. Organizers can follow sales in the Organizer console.
              </NotSupported>
            ) : null
          }
          onReserved={(heldOrderIds, failures) => {
            onReserved()
            if (heldOrderIds.length === 0) {
              const allTaken = failures.every((f) => f.taken)
              toast.error(
                'No seats were held',
                allTaken ? 'Those seats were just taken. Pick different ones and try again.' : failures[0]?.message,
              )
              return
            }
            if (failures.length > 0) {
              toast.warning(
                `${heldOrderIds.length} of ${heldOrderIds.length + failures.length} seats held`,
                'Some seats were taken by someone else.',
              )
            } else {
              toast.success('Seats held for 2 minutes', 'Complete payment before the timer runs out.')
            }
            navigate(`/checkout?orders=${heldOrderIds.join(',')}`, { state: { failures } })
          }}
        />
      </div>
    </section>
  )
}

function EventDetailsSkeleton() {
  return (
    <LoadingRegion label="Loading event">
      <Skeleton height="320px" radius="0" />
      <div className="container page stack">
        <Skeleton width="40%" height="2rem" />
        <Skeleton height="160px" radius="var(--radius-lg)" />
        <Skeleton height="220px" radius="var(--radius-lg)" />
      </div>
    </LoadingRegion>
  )
}
