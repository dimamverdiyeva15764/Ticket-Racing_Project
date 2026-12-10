import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { isApiError, ordersApi } from '../../api/client'
import type { PaymentMethodId } from '../../api/types'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, NotSupported, Skeleton, Spinner } from '../../components/StateViews'
import { useToast } from '../../components/Toast'
import { describeError } from '../../lib/errors'
import { formatCountdown, formatDateTime, formatMoney, pluralize } from '../../lib/format'
import { useDocumentTitle, useNow } from '../../lib/hooks'
import { IdempotencyKeys } from '../../lib/idempotency'
import { PAYMENT_METHODS } from '../../lib/paymentMethods'
import { useAsync } from '../../lib/useAsync'
import type { ReservationFailure } from '../event/SeatPicker'
import { loadCheckout, parseOrderIds, unitPriceOf, type CheckoutData } from './checkoutData'
import { OrderTable } from './OrderTable'
import { PaymentResult } from './PaymentResult'
import { PAYMENT_STEPS, usePayment, type PaymentOutcome } from './usePayment'
import './CheckoutPage.css'

const WARN_AT_MS = 30_000

export function CheckoutPage() {
  useDocumentTitle('Checkout')
  const [params] = useSearchParams()
  const ids = useMemo(() => parseOrderIds(params.get('orders')), [params])
  const idsKey = ids.join(',')
  const location = useLocation()
  const [failures] = useState<ReservationFailure[]>(
    () => (location.state as { failures?: ReservationFailure[] } | null)?.failures ?? [],
  )
  const state = useAsync((signal) => loadCheckout(ids, signal), [idsKey])
  const [outcomes, setOutcomes] = useState<PaymentOutcome[] | null>(null)
  // Lives here (not in the review view) so Idempotency-Keys survive "Back to checkout" retries.
  const payment = usePayment()

  if (ids.length === 0) {
    return (
      <div className="container page">
        <EmptyState
          icon="ticket"
          title="Nothing to check out"
          action={
            <Link to="/events" className="btn btn--primary">
              Find an event
            </Link>
          }
        >
          Pick seats on an event page and they will be held here for you while you pay.
        </EmptyState>
      </div>
    )
  }

  if (state.loading && !state.data) {
    return (
      <div className="container page">
        <LoadingRegion label="Loading your order">
          <div className="checkout">
            <Skeleton height="360px" radius="var(--radius-lg)" />
            <Skeleton height="360px" radius="var(--radius-lg)" />
          </div>
        </LoadingRegion>
      </div>
    )
  }

  if (!state.data) {
    const notYours = isApiError(state.error) && (state.error.status === 403 || state.error.status === 404)
    return (
      <div className="container page">
        {notYours ? (
          <EmptyState
            icon="lock"
            title="We could not find this order"
            action={
              <Link to="/account?tab=bookings" className="btn btn--primary">
                Go to My bookings
              </Link>
            }
          >
            The order does not exist or belongs to another account.
          </EmptyState>
        ) : (
          <ErrorState error={state.error} title="We could not load your order" onRetry={() => state.reload()} />
        )}
      </div>
    )
  }

  if (outcomes) {
    return (
      <div className="container page">
        <PaymentResult
          outcomes={outcomes}
          data={state.data}
          onBackToCheckout={() => {
            setOutcomes(null)
            state.reload()
          }}
        />
      </div>
    )
  }

  return (
    <div className="container page">
      <header className="page-header">
        <div>
          <p className="page-header__eyebrow">Checkout</p>
          <h1 className="page-header__title">Complete your booking</h1>
        </div>
      </header>
      <CheckoutReview
        data={state.data}
        payment={payment}
        failures={failures}
        onRefresh={() => state.reload(true)}
        onPaid={setOutcomes}
      />
    </div>
  )
}

interface ReviewProps {
  data: CheckoutData
  payment: ReturnType<typeof usePayment>
  failures: ReservationFailure[]
  onRefresh: () => void
  onPaid: (outcomes: PaymentOutcome[]) => void
}

function CheckoutReview({ data, payment, failures, onRefresh, onPaid }: ReviewProps) {
  const toast = useToast()
  const navigate = useNavigate()
  const now = useNow(1000)
  const { pay, step } = payment
  const releaseKeys = useRef(new IdempotencyKeys())
  const [method, setMethod] = useState<PaymentMethodId>('pm_card_visa')
  const [confirmRelease, setConfirmRelease] = useState(false)
  const [releasing, setReleasing] = useState(false)

  const held = data.orders.filter((o) => o.status === 'HELD')
  const firstEvent = data.events.get(data.orders[0]?.event_id ?? '')
  const expiries = held.flatMap((o) => (o.expires_at ? [new Date(o.expires_at).getTime()] : []))
  const expiresAt = expiries.length > 0 ? Math.min(...expiries) : null
  const remaining = expiresAt === null ? null : expiresAt - now
  const expired = held.length > 0 && remaining !== null && remaining <= 0
  const total = held.reduce((sum, o) => sum + (unitPriceOf(o, data.events) ?? 0), 0)
  const processing = step !== null

  // When the timer runs out, re-read the orders to show their real status.
  const refreshedAfterExpiry = useRef(false)
  useEffect(() => {
    if (expired && !processing && !refreshedAfterExpiry.current) {
      refreshedAfterExpiry.current = true
      onRefresh()
    }
  }, [expired, processing, onRefresh])

  const onPay = async () => {
    if (processing || expired || held.length === 0) return
    try {
      const result = await pay(held, method)
      if (result) onPaid(result)
    } catch (error) {
      toast.error('Payment could not start', describeError(error))
      onRefresh()
    }
  }

  const onRelease = async () => {
    setReleasing(true)
    const results = await Promise.allSettled(
      held.map(async (o) => {
        const action = `release:${o.order_id}`
        try {
          await ordersApi.release(o.order_id, releaseKeys.current.keyFor(action))
          releaseKeys.current.settle(action)
        } catch (error) {
          if (isApiError(error, 'NOT_RELEASABLE')) {
            releaseKeys.current.settle(action)
            return
          }
          throw error
        }
      }),
    )
    setReleasing(false)
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed) {
      toast.error('Some seats could not be released', describeError(failed.reason))
      setConfirmRelease(false)
      onRefresh()
      return
    }
    toast.success('Seats released', 'They are available to other fans again.')
    navigate(firstEvent ? `/events/${firstEvent.event_id}` : '/events')
  }

  if (held.length === 0) {
    return (
      <div className="checkout-single">
        <EmptyState
          icon="clock"
          title="These seats are no longer awaiting payment"
          action={
            <>
              <Link to="/account?tab=bookings" className="btn btn--primary">
                Go to My bookings
              </Link>
              {firstEvent && (
                <Link to={`/events/${firstEvent.event_id}`} className="btn btn--secondary">
                  Pick seats again
                </Link>
              )}
            </>
          }
        >
          Holds last 2 minutes. Here is the latest status of each seat.
        </EmptyState>
        <OrderTable data={data} />
      </div>
    )
  }

  if (expired && !processing) {
    return (
      <div className="checkout-single">
        <EmptyState
          icon="clock"
          title="Your hold has expired"
          action={
            firstEvent ? (
              <Link to={`/events/${firstEvent.event_id}`} className="btn btn--primary">
                Pick seats again
              </Link>
            ) : (
              <Link to="/events" className="btn btn--primary">
                Browse events
              </Link>
            )
          }
        >
          Seats are held for 2 minutes. The time ran out, so the seats have been released for other fans.
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="checkout">
      <div className="checkout__main">
        <HoldTimer remaining={remaining} />

        {failures.length > 0 && (
          <div className="notice notice--warning" role="status">
            <Icon name="alert-triangle" />
            <div>
              <strong>Not every seat could be held.</strong>
              <ul className="checkout__failures">
                {failures.map((f, i) => (
                  <li key={`${f.label}-${i}`}>
                    {f.label}: {f.message}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <section className="card" aria-labelledby="order-heading">
          <div className="card__header">
            <h2 id="order-heading" className="card__title">
              Order summary
            </h2>
            <span className="badge badge--warning">{pluralize(held.length, 'seat')} held</span>
          </div>
          {[...data.events.values()].map((event) => (
            <div key={event.event_id} className="checkout__event">
              <p className="checkout__event-name">{event.name}</p>
              <p className="muted">
                {formatDateTime(event.starts_at)}
                {event.venue ? ` · ${event.venue}` : ''}
              </p>
            </div>
          ))}
          <OrderTable data={data} onlyHeld />
          <div className="checkout__total">
            <span>Total</span>
            <strong>{formatMoney(total)}</strong>
          </div>
        </section>
      </div>

      <aside className="card checkout__pay" aria-labelledby="pay-heading">
        <div className="card__header">
          <h2 id="pay-heading" className="card__title">
            Payment
          </h2>
          <span className="badge badge--accent">
            <Icon name="shield" size={13} /> Test mode
          </span>
        </div>
        <div className="card__body stack">
          <p className="checkout__test-note">Test mode — simulated payment, no real card data.</p>

          {processing ? (
            <ProcessingSteps step={step} />
          ) : (
            <fieldset className="pay-methods">
              <legend className="field__label">Saved test cards</legend>
              {PAYMENT_METHODS.map((m) => (
                <label key={m.id} className="pay-method">
                  <input
                    type="radio"
                    name="payment-method"
                    value={m.id}
                    checked={method === m.id}
                    onChange={() => setMethod(m.id)}
                  />
                  <span className={`pay-method__brand pay-method__brand--${m.brand}`} aria-hidden="true">
                    {m.brand === 'visa' ? 'VISA' : m.brand === 'mastercard' ? 'MC' : 'TEST'}
                  </span>
                  <span className="pay-method__text">
                    <span className="pay-method__label">
                      {m.label} •••• {m.last4}
                    </span>
                    <span className="pay-method__note">{m.note}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          <button
            type="button"
            className="btn btn--accent btn--lg btn--block"
            onClick={onPay}
            disabled={processing || releasing}
            aria-busy={processing}
          >
            {processing ? (
              <>
                <Spinner size="sm" label="Processing payment" /> Processing…
              </>
            ) : (
              <>
                <Icon name="lock" /> Pay {formatMoney(total)}
              </>
            )}
          </button>

          {confirmRelease ? (
            <div className="checkout__release-confirm" role="group" aria-label="Confirm releasing seats">
              <p>Release {pluralize(held.length, 'seat')}? Someone else may book them right away.</p>
              <div className="checkout__release-actions">
                <button
                  type="button"
                  className="btn btn--danger btn--sm"
                  onClick={onRelease}
                  disabled={releasing || processing}
                >
                  {releasing ? <Spinner size="sm" label="Releasing" /> : <Icon name="trash" size={16} />} Yes, release
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setConfirmRelease(false)}
                  disabled={releasing}
                >
                  Keep my seats
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--ghost btn--block"
              onClick={() => setConfirmRelease(true)}
              disabled={processing}
            >
              Release seats
            </button>
          )}

          <NotSupported title="No refunds after purchase">
            Confirmed tickets cannot be refunded or exchanged in TicketRace.
          </NotSupported>
        </div>
      </aside>
    </div>
  )
}

function HoldTimer({ remaining }: { remaining: number | null }) {
  const [announcement, setAnnouncement] = useState('')
  const lastBucket = useRef<number | null>(null)

  // Announce only at a few thresholds so screen readers are not flooded every second.
  useEffect(() => {
    if (remaining === null) return
    const seconds = Math.ceil(remaining / 1000)
    const bucket = [90, 60, 30, 10].find((t) => seconds <= t && seconds > t - 1.5) ?? null
    if (bucket !== null && bucket !== lastBucket.current) {
      lastBucket.current = bucket
      setAnnouncement(`${bucket} seconds left to complete payment.`)
    }
  }, [remaining])

  if (remaining === null) return null
  const warn = remaining < WARN_AT_MS
  const percent = Math.max(0, Math.min(100, (remaining / 120_000) * 100))

  return (
    <div className={warn ? 'hold-timer hold-timer--warn' : 'hold-timer'}>
      <Icon name="clock" size={22} />
      <div className="hold-timer__text">
        <p className="hold-timer__title">
          {warn ? 'Hurry — your seats are about to be released' : 'Your seats are held'}
        </p>
        <p className="hold-timer__sub">Complete payment before the timer runs out.</p>
      </div>
      <p className="hold-timer__clock" aria-hidden="true">
        {formatCountdown(remaining)}
      </p>
      <span className="visually-hidden" aria-live="assertive">
        {announcement}
      </span>
      <span className="hold-timer__bar" style={{ width: `${percent}%` }} aria-hidden="true" />
    </div>
  )
}

function ProcessingSteps({ step }: { step: number | null }) {
  return (
    <ol className="pay-steps" aria-live="polite">
      {PAYMENT_STEPS.map((label, i) => {
        const state = step === null || i > step ? 'todo' : i === step ? 'active' : 'done'
        return (
          <li key={label} className={`pay-steps__item pay-steps__item--${state}`}>
            <span className="pay-steps__marker" aria-hidden="true">
              {state === 'done' ? <Icon name="check" size={14} /> : state === 'active' ? <Spinner size="sm" label="In progress" /> : i + 1}
            </span>
            <span>
              {label}
              {state === 'active' && <span className="visually-hidden"> — in progress</span>}
              {state === 'done' && <span className="visually-hidden"> — done</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
