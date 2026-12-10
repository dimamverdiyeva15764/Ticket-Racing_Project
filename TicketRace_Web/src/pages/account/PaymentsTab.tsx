import { Link } from 'react-router-dom'
import { paymentsApi } from '../../api/client'
import { Icon } from '../../components/Icon'
import { EmptyState, ErrorState, LoadingRegion, Skeleton } from '../../components/StateViews'
import { PaymentStatusBadge } from '../../components/StatusBadge'
import { formatMoney, formatShortDateTime, shortRef } from '../../lib/format'
import { paymentMethodLabel } from '../../lib/paymentMethods'
import { useAsync } from '../../lib/useAsync'

export function PaymentsTab() {
  const { data, error, loading, reload } = useAsync((signal) => paymentsApi.list(signal), [])

  if (loading && !data) {
    return (
      <LoadingRegion label="Loading payment history">
        <Skeleton height="240px" radius="var(--radius-lg)" />
      </LoadingRegion>
    )
  }
  if (!data) return <ErrorState error={error} title="We could not load your payments" onRetry={() => reload()} />
  if (data.length === 0) {
    return (
      <EmptyState
        icon="credit-card"
        title="No payments yet"
        action={
          <Link to="/events" className="btn btn--primary">
            Find an event
          </Link>
        }
      >
        Payments appear here as soon as you pay for held seats.
      </EmptyState>
    )
  }

  return (
    <section className="card" aria-labelledby="payments-heading">
      <div className="card__header">
        <h2 id="payments-heading" className="card__title">
          Payment history
        </h2>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => reload(true)}>
          <Icon name="refresh" size={16} /> Refresh
        </button>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Booking</th>
              <th scope="col">Method</th>
              <th scope="col">Status</th>
              <th scope="col">Last update</th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.payment_key}>
                <td>{formatShortDateTime(p.created_at)}</td>
                <td>
                  <Link to={`/account/bookings/${p.order_id}`} className="mono" title={p.order_id}>
                    {shortRef(p.order_id)}
                  </Link>
                </td>
                <td>{paymentMethodLabel(p.payment_method)}</td>
                <td>
                  <PaymentStatusBadge status={p.status} />
                </td>
                <td className="muted">{formatShortDateTime(p.updated_at)}</td>
                <td className="num">{formatMoney(p.amount_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="field__hint payments-note">Showing your 100 most recent payments. All payments are simulated test payments.</p>
    </section>
  )
}
