import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from '../../components/Icon'
import { OrderStatusBadge } from '../../components/StatusBadge'
import { formatDateTime, formatMoney, pluralize, shortRef } from '../../lib/format'
import { paymentMethodLabel } from '../../lib/paymentMethods'
import { unitPriceOf, type CheckoutData } from './checkoutData'
import type { PaymentOutcome } from './usePayment'

interface PaymentResultProps {
  outcomes: PaymentOutcome[]
  data: CheckoutData
  onBackToCheckout: () => void
}

type Tone = 'success' | 'danger' | 'warning'

const DECLINED_NOTICE =
  'Your previous card was declined and those seats were released. Choose your seats again and try another test card.'

export function PaymentResult({ outcomes, data, onBackToCheckout }: PaymentResultProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => headingRef.current?.focus(), [])

  const confirmed = outcomes.filter((o) => o.kind === 'confirmed')
  const declined = outcomes.filter((o) => o.kind === 'declined')
  const retryable = outcomes.some((o) => o.kind === 'error')
  const processing = outcomes.some((o) => o.kind === 'processing' || o.kind === 'review')
  const event = data.events.get(outcomes[0]?.order?.event_id ?? data.orders[0]?.event_id ?? '')
  const eventLink = event ? `/events/${event.event_id}` : '/events'
  const paidTotal = confirmed.reduce(
    (sum, o) => sum + (o.order ? (unitPriceOf(o.order, data.events) ?? 0) : 0),
    0,
  )
  const method = confirmed[0]?.order?.payment_method ?? null

  let tone: Tone
  let icon: IconName
  let title: string
  let lead: string
  if (confirmed.length === outcomes.length) {
    tone = 'success'
    icon = 'check-circle'
    title = "You're going!"
    lead = `${pluralize(confirmed.length, 'ticket')} confirmed${event ? ` for ${event.name}` : ''}.`
  } else if (declined.length === outcomes.length) {
    tone = 'danger'
    icon = 'alert-circle'
    title = 'Your card was declined — the seats were released'
    lead = 'No money was taken. Pick your seats again and pay with a different card.'
  } else if (confirmed.length > 0) {
    tone = 'warning'
    icon = 'alert-triangle'
    title = `${confirmed.length} of ${outcomes.length} tickets confirmed`
    lead = 'Some seats could not be paid for. See the details for each seat below.'
  } else {
    tone = processing ? 'warning' : 'danger'
    icon = processing ? 'clock' : 'alert-circle'
    title = processing ? 'Payment is still processing' : 'Payment was not completed'
    lead = processing
      ? 'We have not received a final answer yet. Your booking will update in My bookings.'
      : 'None of the seats were paid for. See the details for each seat below.'
  }

  return (
    <div className="result">
      <div className={`result__hero result__hero--${tone}`}>
        <span className="result__icon">
          <Icon name={icon} size={34} />
        </span>
        <h1 className="result__title" tabIndex={-1} ref={headingRef}>
          {title}
        </h1>
        <p className="result__lead">{lead}</p>
        {event && (
          <p className="result__event">
            <strong>{event.name}</strong> · {formatDateTime(event.starts_at)}
            {event.venue ? ` · ${event.venue}` : ''}
          </p>
        )}
      </div>

      <section className="card" aria-labelledby="result-details">
        <div className="card__header">
          <h2 id="result-details" className="card__title">
            {confirmed.length > 0 ? 'Your booking' : 'What happened'}
          </h2>
          {confirmed.length > 0 && (
            <span className="result__paid">
              Paid <strong>{formatMoney(paidTotal)}</strong>
              {method ? ` · ${paymentMethodLabel(method)}` : ''}
            </span>
          )}
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Booking reference</th>
                <th scope="col">Seat</th>
                <th scope="col">Status</th>
                <th scope="col">Details</th>
                <th scope="col" className="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {outcomes.map((o) => {
                const price = o.order ? unitPriceOf(o.order, data.events) : null
                return (
                  <tr key={o.orderId}>
                    <td>
                      <Link to={`/account/bookings/${o.orderId}`} className="mono" title={o.orderId}>
                        {shortRef(o.orderId)}
                      </Link>
                    </td>
                    <td>{o.order ? `Section ${o.order.section} · Seat ${o.order.seat_no}` : '—'}</td>
                    <td>{o.order ? <OrderStatusBadge status={o.order.status} /> : '—'}</td>
                    <td className="result__message">{o.message}</td>
                    <td className="num">{price === null ? '—' : formatMoney(price)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="result__actions">
        {confirmed.length > 0 && (
          <Link to="/account?tab=bookings" className="btn btn--primary btn--lg">
            <Icon name="ticket" /> View My bookings
          </Link>
        )}
        {retryable && (
          <button type="button" className="btn btn--accent btn--lg" onClick={onBackToCheckout}>
            <Icon name="refresh" /> Back to checkout
          </button>
        )}
        {declined.length > 0 && (
          <Link
            to={eventLink}
            state={{ notice: DECLINED_NOTICE }}
            className={confirmed.length > 0 ? 'btn btn--secondary btn--lg' : 'btn btn--primary btn--lg'}
          >
            Pick seats again
          </Link>
        )}
        {confirmed.length === 0 && declined.length === 0 && !retryable && (
          <Link to="/account?tab=bookings" className="btn btn--primary btn--lg">
            Go to My bookings
          </Link>
        )}
        <Link to="/events" className="btn btn--ghost btn--lg">
          Browse more events
        </Link>
      </div>
    </div>
  )
}
