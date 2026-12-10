import { OrderStatusBadge } from '../../components/StatusBadge'
import { formatMoney } from '../../lib/format'
import { unitPriceOf, type CheckoutData } from './checkoutData'

export function OrderTable({ data, onlyHeld = false }: { data: CheckoutData; onlyHeld?: boolean }) {
  const rows = onlyHeld ? data.orders.filter((o) => o.status === 'HELD') : data.orders
  const multipleEvents = data.events.size > 1
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {multipleEvents && <th scope="col">Event</th>}
            <th scope="col">Section</th>
            <th scope="col">Seat</th>
            <th scope="col">Status</th>
            <th scope="col" className="num">
              Price
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => {
            const price = unitPriceOf(o, data.events)
            return (
              <tr key={o.order_id}>
                {multipleEvents && <td>{data.events.get(o.event_id)?.name ?? '—'}</td>}
                <td>{o.section}</td>
                <td>Seat {o.seat_no}</td>
                <td>
                  <OrderStatusBadge status={o.status} />
                </td>
                <td className="num">{price === null ? '—' : formatMoney(price)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
