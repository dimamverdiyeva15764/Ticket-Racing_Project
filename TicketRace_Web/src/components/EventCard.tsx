import { Link } from 'react-router-dom'
import type { TicketEvent } from '../api/types'
import { categoryLabel } from '../lib/categories'
import { inventoryOf, isPast, lowestPrice } from '../lib/events'
import { formatDateTime, formatDay, formatMoney, formatMonth } from '../lib/format'
import { AvailabilityBar } from './AvailabilityBar'
import { EventArt } from './EventArt'
import { Icon } from './Icon'
import { Skeleton } from './StateViews'
import './EventCard.css'

export function EventCard({ event }: { event: TicketEvent }) {
  const inventory = inventoryOf(event)
  const price = lowestPrice(event)
  const past = isPast(event)

  return (
    <article className="event-card">
      <EventArt category={event.category} imageUrl={event.image_url}>
        <span className="event-card__date" aria-hidden="true">
          <span className="event-card__month">{formatMonth(event.starts_at)}</span>
          <span className="event-card__day">{formatDay(event.starts_at)}</span>
        </span>
        <span className="badge event-card__category">{categoryLabel(event.category)}</span>
      </EventArt>
      <div className="event-card__body">
        <h3 className="event-card__title">
          <Link to={`/events/${event.event_id}`} className="event-card__link">
            {event.name}
          </Link>
        </h3>
        <p className="event-card__meta">
          <Icon name="calendar" size={15} />
          <time dateTime={event.starts_at}>{formatDateTime(event.starts_at)}</time>
        </p>
        <p className="event-card__meta">
          <Icon name="map-pin" size={15} />
          <span>{event.venue ?? 'Venue to be announced'}</span>
        </p>
        <div className="event-card__footer">
          {past ? (
            <span className="badge">Event ended</span>
          ) : (
            <AvailabilityBar available={inventory.available} total={inventory.total} compact />
          )}
          {price !== null && (
            <p className="event-card__price">
              <span className="event-card__from">from</span> {formatMoney(price, true)}
            </p>
          )}
        </div>
      </div>
    </article>
  )
}

export function EventCardSkeleton() {
  return (
    <div className="event-card event-card--skeleton" aria-hidden="true">
      <Skeleton height="auto" radius="0" className="event-card__skeleton-art" />
      <div className="event-card__body">
        <Skeleton width="75%" height="1.25rem" />
        <Skeleton width="55%" />
        <Skeleton width="45%" />
        <Skeleton width="100%" height="6px" />
      </div>
    </div>
  )
}
