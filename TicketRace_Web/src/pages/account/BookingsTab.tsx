import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { eventsApi, isApiError, ordersApi } from '../../api/client'
import type { Order, OrderStatus, TicketEvent } from '../../api/types'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, Skeleton, Spinner } from '../../components/StateViews'
import { OrderStatusBadge } from '../../components/StatusBadge'
import { useToast } from '../../components/Toast'
import { describeError } from '../../lib/errors'
import { formatDateTime, formatMoney, formatShortDateTime, shortRef } from '../../lib/format'
import { IdempotencyKeys } from '../../lib/idempotency'
import { useAsync } from '../../lib/useAsync'

type Filter = 'all' | 'awaiting' | 'confirmed' | 'ended' | 'review'

const FILTERS: { id: Filter; label: string; statuses: OrderStatus[] | null }[] = [
  { id: 'all', label: 'All', statuses: null },
  { id: 'awaiting', label: 'Awaiting payment', statuses: ['PENDING', 'HELD', 'PAYING'] },
  { id: 'confirmed', label: 'Confirmed', statuses: ['CONFIRMED'] },
  { id: 'review', label: 'Under review', statuses: ['UNDER_REVIEW'] },
  { id: 'ended', label: 'Cancelled & expired', statuses: ['CANCELLED', 'EXPIRED', 'REJECTED'] },
]

interface BookingsData {
  orders: Order[]
  events: Map<string, TicketEvent>
  eventsFailed: boolean
}

async function loadBookings(signal: AbortSignal): Promise<BookingsData> {
  const [orders, events] = await Promise.all([
    ordersApi.list(signal),
    eventsApi.list(signal).catch((error: unknown) => {
      if (signal.aborted) throw error
      return null
    }),
  ])
  return {
    orders,
    events: new Map((events ?? []).map((e) => [e.event_id, e])),
    eventsFailed: events === null,
  }
}

function priceOf(order: Order, events: Map<string, TicketEvent>): number | null {
  if (order.amount_cents !== null) return order.amount_cents
  return events.get(order.event_id)?.sections.find((s) => s.section === order.section)?.price_cents ?? null
}

export function BookingsTab() {
  const [params, setParams] = useSearchParams()
  const filterParam = params.get('status')
  const filter: Filter = FILTERS.some((f) => f.id === filterParam) ? (filterParam as Filter) : 'all'
  const { data, error, loading, reload } = useAsync(loadBookings, [])
  const toast = useToast()
  const releaseKeys = useRef(new IdempotencyKeys())
  const [confirming, setConfirming] = useState<string | null>(null)
  const [releasing, setReleasing] = useState<string | null>(null)

  const counts = useMemo(() => {
    const map = new Map<Filter, number>()
    for (const f of FILTERS) {
      map.set(f.id, (data?.orders ?? []).filter((o) => !f.statuses || f.statuses.includes(o.status)).length)
    }
    return map
  }, [data])

  const groups = useMemo(() => {
    const statuses = FILTERS.find((f) => f.id === filter)?.statuses ?? null
    const visible = (data?.orders ?? []).filter((o) => !statuses || statuses.includes(o.status))
    const byEvent = new Map<string, Order[]>()
    for (const o of visible) byEvent.set(o.event_id, [...(byEvent.get(o.event_id) ?? []), o])
    return [...byEvent.entries()]
  }, [data, filter])

  const setFilter = (next: Filter) => {
    const p = new URLSearchParams(params)
    if (next === 'all') p.delete('status')
    else p.set('status', next)
    setParams(p, { replace: true })
  }

  const release = async (order: Order) => {
    const action = `release:${order.order_id}`
    setReleasing(order.order_id)
    try {
      await ordersApi.release(order.order_id, releaseKeys.current.keyFor(action))
      releaseKeys.current.settle(action)
      toast.success('Seat released', `Section ${order.section}, seat ${order.seat_no} is available again.`)
    } catch (err) {
      if (isApiError(err, 'NOT_RELEASABLE')) releaseKeys.current.settle(action)
      toast.error('Could not release the seat', describeError(err))
    } finally {
      setReleasing(null)
      setConfirming(null)
      reload(true)
    }
  }

  if (loading && !data) {
    return (
      <LoadingRegion label="Loading your bookings">
        <div className="stack">
          <Skeleton height="40px" width="60%" />
          <Skeleton height="160px" radius="var(--radius-lg)" />
          <Skeleton height="160px" radius="var(--radius-lg)" />
        </div>
      </LoadingRegion>
    )
  }
  if (!data) return <ErrorState error={error} title="We could not load your bookings" onRetry={() => reload()} />
  if (data.orders.length === 0) {
    return (
      <EmptyState
        icon="ticket"
        title="No bookings yet"
        action={
          <Link to="/events" className="btn btn--primary">
            Find an event
          </Link>
        }
      >
        When you reserve seats they show up here, together with their status.
      </EmptyState>
    )
  }

  return (
    <div className="bookings">
      <div className="bookings__toolbar">
        <div className="chips" role="group" aria-label="Filter bookings by status">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className="chip"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span className="chip__count">{counts.get(f.id) ?? 0}</span>
            </button>
          ))}
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => reload(true)}>
          <Icon name="refresh" size={16} /> Refresh
        </button>
      </div>

      {data.eventsFailed && (
        <p className="notice notice--warning">
          <Icon name="alert-triangle" /> Event details could not be loaded, so event names are missing.
        </p>
      )}
      <p className="field__hint">Showing your 100 most recent bookings.</p>

      {groups.length === 0 ? (
        <EmptyState compact icon="filter" title="No bookings with this status">
          Choose another filter to see the rest of your bookings.
        </EmptyState>
      ) : (
        groups.map(([eventId, orders]) => {
          const event = data.events.get(eventId)
          const heldIds = orders.filter((o) => o.status === 'HELD').map((o) => o.order_id)
          return (
            <section key={eventId} className="card booking-group">
              <div className="card__header">
                <div>
                  <h2 className="card__title">
                    {event ? <Link to={`/events/${eventId}`}>{event.name}</Link> : 'Event'}
                  </h2>
                  {event && (
                    <p className="muted booking-group__meta">
                      {formatDateTime(event.starts_at)}
                      {event.venue ? ` · ${event.venue}` : ''}
                    </p>
                  )}
                </div>
                {heldIds.length > 0 && (
                  <Link to={`/checkout?orders=${heldIds.join(',')}`} className="btn btn--accent btn--sm">
                    <Icon name="credit-card" size={16} /> Pay for {heldIds.length} held
                  </Link>
                )}
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Reference</th>
                      <th scope="col">Seat</th>
                      <th scope="col">Status</th>
                      <th scope="col">Booked</th>
                      <th scope="col" className="num">
                        Price
                      </th>
                      <th scope="col">
                        <span className="visually-hidden">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => {
                      const price = priceOf(o, data.events)
                      return (
                        <tr key={o.order_id}>
                          <td>
                            <Link to={`/account/bookings/${o.order_id}`} className="mono" title={o.order_id}>
                              {shortRef(o.order_id)}
                            </Link>
                          </td>
                          <td>
                            Section {o.section} · Seat {o.seat_no}
                          </td>
                          <td>
                            <OrderStatusBadge status={o.status} />
                          </td>
                          <td className="muted">{formatShortDateTime(o.created_at)}</td>
                          <td className="num">{price === null ? '—' : formatMoney(price)}</td>
                          <td className="booking-actions">
                            {o.status === 'HELD' &&
                              (confirming === o.order_id ? (
                                <span className="booking-actions__confirm">
                                  <button
                                    type="button"
                                    className="btn btn--danger btn--sm"
                                    onClick={() => release(o)}
                                    disabled={releasing === o.order_id}
                                  >
                                    {releasing === o.order_id ? <Spinner size="sm" label="Releasing" /> : null}
                                    Release seat {o.seat_no}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn--ghost btn--sm"
                                    onClick={() => setConfirming(null)}
                                    disabled={releasing === o.order_id}
                                  >
                                    Keep
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  onClick={() => setConfirming(o.order_id)}
                                >
                                  Release
                                </button>
                              ))}
                            <Link to={`/account/bookings/${o.order_id}`} className="btn btn--ghost btn--sm">
                              Details
                            </Link>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
