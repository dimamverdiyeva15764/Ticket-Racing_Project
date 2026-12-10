import { useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { eventsApi, isApiError, ordersApi, paymentsApi } from '../../api/client'
import type { Order, Payment, TicketEvent } from '../../api/types'
import { EventArt } from '../../components/EventArt'
import { Icon, type IconName } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, NotSupported, Skeleton, Spinner } from '../../components/StateViews'
import { OrderStatusBadge, PaymentStatusBadge } from '../../components/StatusBadge'
import { useToast } from '../../components/Toast'
import { describeError } from '../../lib/errors'
import { formatDateTime, formatMoney, formatShortDateTime, shortRef } from '../../lib/format'
import { useDocumentTitle } from '../../lib/hooks'
import { IdempotencyKeys } from '../../lib/idempotency'
import { paymentMethodLabel } from '../../lib/paymentMethods'
import { useAsync } from '../../lib/useAsync'
import './AccountPage.css'

interface BookingData {
  order: Order
  event: TicketEvent | null
  payment: Payment | null
}

async function loadBooking(orderId: string, signal: AbortSignal): Promise<BookingData> {
  const order = await ordersApi.get(orderId, signal)
  const optional = <T,>(p: Promise<T>) =>
    p.catch((error: unknown) => {
      if (signal.aborted) throw error
      return null
    })
  const [event, payments] = await Promise.all([
    optional(eventsApi.get(order.event_id, signal)),
    optional(paymentsApi.list(signal)),
  ])
  return { order, event, payment: payments?.find((p) => p.order_id === orderId) ?? null }
}

type StepState = 'done' | 'current' | 'failed'

interface TimelineStep {
  title: string
  detail?: string
  time?: string
  state: StepState
}

function buildTimeline(order: Order): TimelineStep[] {
  const s = order.status
  const reachedHold = s !== 'PENDING'
  const paymentStarted = ['PAYING', 'CONFIRMED', 'UNDER_REVIEW', 'REJECTED'].includes(s) ||
    (s === 'CANCELLED' && order.reason === 'PAYMENT_DECLINED')
  const steps: TimelineStep[] = [
    { title: 'Seat requested', time: order.created_at, state: 'done' },
    {
      title: 'Seat held',
      detail: s === 'HELD' && order.expires_at ? `Held until ${formatDateTime(order.expires_at)}` : undefined,
      state: reachedHold ? 'done' : 'current',
    },
  ]

  if (s === 'HELD') {
    steps.push({ title: 'Waiting for payment', state: 'current' })
    return steps
  }
  if (s === 'PENDING') return steps
  if (s === 'EXPIRED') {
    steps.push({ title: 'Hold expired', detail: 'The seat was released.', time: order.updated_at, state: 'failed' })
    return steps
  }
  if (s === 'CANCELLED' && !paymentStarted) {
    steps.push({ title: 'Released', detail: 'The hold was cancelled.', time: order.updated_at, state: 'failed' })
    return steps
  }

  steps.push({
    title: 'Payment',
    detail: order.payment_method ? paymentMethodLabel(order.payment_method) : undefined,
    state: s === 'PAYING' ? 'current' : 'done',
  })
  const final: Partial<Record<Order['status'], TimelineStep>> = {
    CONFIRMED: { title: 'Ticket confirmed', time: order.updated_at, state: 'done' },
    CANCELLED: {
      title: 'Card declined',
      detail: 'No money was taken and the seat was released.',
      time: order.updated_at,
      state: 'failed',
    },
    REJECTED: { title: 'Rejected', detail: order.reason ?? undefined, time: order.updated_at, state: 'failed' },
    UNDER_REVIEW: { title: 'Under review', detail: 'We will update this booking.', time: order.updated_at, state: 'current' },
  }
  const last = final[s]
  if (last) steps.push(last)
  return steps
}

const STEP_ICON: Record<StepState, IconName> = {
  done: 'check',
  current: 'clock',
  failed: 'x',
}

export function BookingDetailsPage() {
  const { orderId = '' } = useParams()
  useDocumentTitle(`Booking ${shortRef(orderId)}`)
  const { data, error, loading, reload } = useAsync((signal) => loadBooking(orderId, signal), [orderId])
  const toast = useToast()
  const keys = useRef(new IdempotencyKeys())
  const [releasing, setReleasing] = useState(false)

  if (loading && !data) {
    return (
      <div className="container page">
        <LoadingRegion label="Loading booking">
          <div className="stack">
            <Skeleton width="40%" height="2rem" />
            <Skeleton height="200px" radius="var(--radius-lg)" />
            <Skeleton height="200px" radius="var(--radius-lg)" />
          </div>
        </LoadingRegion>
      </div>
    )
  }
  if (!data) {
    const missing = isApiError(error) && (error.status === 404 || error.status === 403)
    return (
      <div className="container page">
        {missing ? (
          <EmptyState
            icon="search"
            title="Booking not found"
            action={
              <Link to="/account?tab=bookings" className="btn btn--primary">
                Back to My bookings
              </Link>
            }
          >
            This booking does not exist or belongs to another account.
          </EmptyState>
        ) : (
          <ErrorState error={error} title="We could not load this booking" onRetry={() => reload()} />
        )}
      </div>
    )
  }

  const { order, event, payment } = data
  const price =
    order.amount_cents ?? event?.sections.find((s) => s.section === order.section)?.price_cents ?? null
  const timeline = buildTimeline(order)

  const release = async () => {
    const action = `release:${order.order_id}`
    setReleasing(true)
    try {
      await ordersApi.release(order.order_id, keys.current.keyFor(action))
      keys.current.settle(action)
      toast.success('Seat released')
    } catch (err) {
      if (isApiError(err, 'NOT_RELEASABLE')) keys.current.settle(action)
      toast.error('Could not release the seat', describeError(err))
    } finally {
      setReleasing(false)
      reload(true)
    }
  }

  return (
    <div className="container page">
      <Link to="/account?tab=bookings" className="back-link">
        <Icon name="arrow-left" size={16} /> My bookings
      </Link>
      <header className="page-header">
        <div>
          <p className="page-header__eyebrow">Booking</p>
          <h1 className="page-header__title">
            <span className="mono">{shortRef(order.order_id)}</span>
          </h1>
          <p className="page-header__subtitle">
            Full reference <span className="mono">{order.order_id}</span>
          </p>
        </div>
        <OrderStatusBadge status={order.status} />
      </header>

      <div className="booking-detail">
        <div className="booking-detail__main">
          <section className="card booking-event">
            <EventArt category={event?.category ?? null} imageUrl={event?.image_url ?? null} />
            <div className="card__body">
              {event ? (
                <>
                  <h2 className="booking-event__name">
                    <Link to={`/events/${event.event_id}`}>{event.name}</Link>
                  </h2>
                  <p className="muted">
                    {formatDateTime(event.starts_at)}
                    {event.venue ? ` · ${event.venue}` : ''}
                  </p>
                </>
              ) : (
                <p className="muted">Event details are unavailable right now.</p>
              )}
              <dl className="booking-facts">
                <div>
                  <dt>Section</dt>
                  <dd>{order.section}</dd>
                </div>
                <div>
                  <dt>Seat</dt>
                  <dd>{order.seat_no}</dd>
                </div>
                <div>
                  <dt>Price</dt>
                  <dd>{price === null ? '—' : formatMoney(price)}</dd>
                </div>
                <div>
                  <dt>Last update</dt>
                  <dd>{formatShortDateTime(order.updated_at)}</dd>
                </div>
              </dl>
              {order.status === 'HELD' && (
                <div className="booking-detail__actions">
                  <Link to={`/checkout?orders=${order.order_id}`} className="btn btn--accent">
                    <Icon name="credit-card" /> Complete payment
                  </Link>
                  <button type="button" className="btn btn--danger" onClick={release} disabled={releasing}>
                    {releasing ? <Spinner size="sm" label="Releasing" /> : <Icon name="trash" size={16} />} Release seat
                  </button>
                </div>
              )}
              {order.status === 'CONFIRMED' && (
                <NotSupported title="Refunds are not available">
                  Confirmed tickets cannot be refunded or cancelled in TicketRace.
                </NotSupported>
              )}
            </div>
          </section>

          <section className="card card__body" aria-labelledby="payment-heading">
            <h2 id="payment-heading" className="section-title">
              Payment
            </h2>
            {payment ? (
              <dl className="booking-facts">
                <div>
                  <dt>Status</dt>
                  <dd>
                    <PaymentStatusBadge status={payment.status} />
                  </dd>
                </div>
                <div>
                  <dt>Amount</dt>
                  <dd>{formatMoney(payment.amount_cents)}</dd>
                </div>
                <div>
                  <dt>Method</dt>
                  <dd>{paymentMethodLabel(payment.payment_method)}</dd>
                </div>
                <div>
                  <dt>Started</dt>
                  <dd>{formatShortDateTime(payment.created_at)}</dd>
                </div>
              </dl>
            ) : (
              <p className="muted">No payment has been made for this booking.</p>
            )}
          </section>
        </div>

        <section className="card card__body" aria-labelledby="timeline-heading">
          <h2 id="timeline-heading" className="section-title">
            Status timeline
          </h2>
          <ol className="timeline">
            {timeline.map((step) => {
              return (
                <li key={step.title} className={`timeline__item timeline__item--${step.state}`}>
                  <span className="timeline__marker" aria-hidden="true">
                    <Icon name={STEP_ICON[step.state]} size={14} />
                  </span>
                  <div>
                    <p className="timeline__title">{step.title}</p>
                    {step.detail && <p className="timeline__detail">{step.detail}</p>}
                    {step.time && (
                      <p className="timeline__time">
                        <time dateTime={step.time}>{formatShortDateTime(step.time)}</time>
                      </p>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      </div>
    </div>
  )
}
