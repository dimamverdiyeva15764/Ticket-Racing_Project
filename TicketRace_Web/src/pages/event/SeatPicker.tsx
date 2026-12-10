import { useEffect, useState, type ReactNode } from 'react'
import { eventsApi } from '../../api/client'
import type { TicketEvent } from '../../api/types'
import { Icon } from '../../components/Icon'
import { SeatLegend, SeatMap } from '../../components/SeatMap'
import { ErrorState, Skeleton, Spinner } from '../../components/StateViews'
import { formatMoney, pluralize } from '../../lib/format'
import { useInterval } from '../../lib/hooks'
import { useAsync } from '../../lib/useAsync'
import { useReservation, type ReservationOutcome, type ReservationTarget } from './useReservation'

const MAX_TICKETS = 6
const SEAT_REFRESH_MS = 5000

export interface ReservationFailure {
  label: string
  message: string
  /** true when someone else holds the seat (409); false for errors such as network or session problems */
  taken: boolean
}

interface SeatPickerProps {
  event: TicketEvent
  canReserve: boolean
  /** Shown instead of the reserve button when the visitor cannot book. */
  blockedReason: ReactNode
  onReserved: (heldOrderIds: string[], failures: ReservationFailure[]) => void
}

type Mode = 'pick' | 'best'

function defaultSection(event: TicketEvent): string {
  return (event.sections.find((s) => s.available > 0) ?? event.sections[0])?.section ?? ''
}

export function SeatPicker({ event, canReserve, blockedReason, onReserved }: SeatPickerProps) {
  const [sectionName, setSectionName] = useState(() => defaultSection(event))
  const [mode, setMode] = useState<Mode>('pick')
  const [selected, setSelected] = useState<number[]>([])
  const [quantity, setQuantity] = useState(1)
  const [liveNote, setLiveNote] = useState('')

  const section = event.sections.find((s) => s.section === sectionName)
  const seatsState = useAsync(
    (signal) => eventsApi.seats(event.event_id, sectionName, signal),
    [event.event_id, sectionName],
  )
  const { data: seatData, reload: reloadSeats } = seatsState
  const { reserve, busy, outcomes, clearOutcomes } = useReservation(event.event_id, sectionName)
  useInterval(() => reloadSeats(true), sectionName && !busy ? SEAT_REFRESH_MS : null)

  const seats = seatData?.section === sectionName ? seatData.seats : null
  const availableCount = seats ? seats.filter((s) => s.status === 'AVAILABLE').length : section?.available ?? 0
  const maxQuantity = Math.max(0, Math.min(MAX_TICKETS, availableCount))

  // Drop selected seats that someone else grabbed since the last refresh.
  useEffect(() => {
    if (!seats) return
    const lost = selected.filter((n) => seats.find((s) => s.seat_no === n)?.status !== 'AVAILABLE')
    if (lost.length === 0) return
    setSelected((current) => current.filter((n) => !lost.includes(n)))
    setLiveNote(
      `${lost.length === 1 ? `Seat ${lost[0]} was` : `Seats ${lost.join(', ')} were`} just taken by someone else and removed from your selection.`,
    )
  }, [seats, selected])

  useEffect(() => {
    setQuantity((q) => Math.min(Math.max(1, q), Math.max(1, maxQuantity)))
  }, [maxQuantity])

  const changeSection = (name: string) => {
    if (name === sectionName) return
    setSectionName(name)
    setSelected([])
    setLiveNote('')
    clearOutcomes()
  }

  const toggleSeat = (seatNo: number) => {
    setLiveNote('')
    setSelected((current) =>
      current.includes(seatNo)
        ? current.filter((n) => n !== seatNo)
        : current.length >= MAX_TICKETS
          ? current
          : [...current, seatNo].sort((a, b) => a - b),
    )
  }

  const ticketCount = mode === 'pick' ? selected.length : maxQuantity > 0 ? quantity : 0
  const unitPrice = section?.price_cents ?? 0
  const total = unitPrice * ticketCount

  const onReserve = async () => {
    if (!canReserve || ticketCount === 0 || busy) return
    const targets: ReservationTarget[] =
      mode === 'pick'
        ? selected.map((seatNo) => ({ kind: 'seat', seatNo }))
        : Array.from({ length: quantity }, (_, index) => ({ kind: 'best', index }))
    const results = await reserve(targets)
    const heldIds = results.flatMap((r) => (r.result === 'held' && r.order ? [r.order.order_id] : []))
    const failures = results
      .filter((r) => r.result !== 'held')
      .map(({ label, message, result }) => ({ label, message, taken: result === 'taken' }))
    setSelected([])
    reloadSeats(true)
    onReserved(heldIds, failures)
  }

  if (event.sections.length === 0) {
    return <p className="muted">This event has no seating sections yet.</p>
  }

  return (
    <div className="seat-picker">
      <div className="seat-picker__main">
        <div className="seat-picker__controls">
          <div>
            <p className="field__label" id="section-label">
              Section
            </p>
            <div className="chips" role="group" aria-labelledby="section-label">
              {event.sections.map((s) => (
                <button
                  key={s.section}
                  type="button"
                  className="chip"
                  aria-pressed={s.section === sectionName}
                  onClick={() => changeSection(s.section)}
                  disabled={busy}
                >
                  {s.section}
                  <span className="chip__count">{formatMoney(s.price_cents, true)}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="field__label" id="mode-label">
              How to choose
            </p>
            <div className="segmented" role="group" aria-labelledby="mode-label">
              <button
                type="button"
                className="segmented__option"
                aria-pressed={mode === 'pick'}
                onClick={() => setMode('pick')}
                disabled={busy}
              >
                Pick on map
              </button>
              <button
                type="button"
                className="segmented__option"
                aria-pressed={mode === 'best'}
                onClick={() => setMode('best')}
                disabled={busy}
              >
                Best available
              </button>
            </div>
          </div>
        </div>

        <div className="seat-picker__map-head">
          <SeatLegend />
          <span className="seat-picker__live">
            {seatsState.loading && seats ? <Spinner size="sm" label="Refreshing seats" /> : <span className="live-dot" />}
            Live · updates every 5 s
          </span>
        </div>

        <p className="visually-hidden" aria-live="polite">
          {liveNote}
        </p>
        {liveNote && (
          <p className="notice notice--warning">
            <Icon name="alert-triangle" /> {liveNote}
          </p>
        )}

        {seats ? (
          <SeatMap
            seats={seats}
            selected={mode === 'pick' ? selected : []}
            onToggle={toggleSeat}
            limitReached={selected.length >= MAX_TICKETS}
            disabled={mode !== 'pick' || busy}
            sectionName={sectionName}
          />
        ) : seatsState.error ? (
          <ErrorState compact error={seatsState.error} title="Seat map unavailable" onRetry={() => reloadSeats()} />
        ) : (
          <Skeleton height="260px" radius="var(--radius-lg)" />
        )}
        {mode === 'best' && seats && (
          <p className="field__hint">The map is shown for reference — we will pick the best seats left for you.</p>
        )}
        {seats && seatsState.error ? (
          <p className="field__hint">Live updates paused — showing the last known seat map.</p>
        ) : null}
      </div>

      <aside className="seat-summary" aria-labelledby="summary-heading">
        <h3 id="summary-heading" className="seat-summary__title">
          Your selection
        </h3>
        <dl className="seat-summary__rows">
          <div>
            <dt>Section</dt>
            <dd>{sectionName}</dd>
          </div>
          <div>
            <dt>Seats</dt>
            <dd>
              {mode === 'best'
                ? 'Best available'
                : selected.length > 0
                  ? selected.join(', ')
                  : 'None selected'}
            </dd>
          </div>
          {mode === 'best' && (
            <div>
              <dt>
                <label htmlFor="quantity">Quantity</label>
              </dt>
              <dd>
                <select
                  id="quantity"
                  className="select seat-summary__qty"
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  disabled={busy || maxQuantity === 0}
                >
                  {Array.from({ length: Math.max(1, maxQuantity) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </dd>
            </div>
          )}
          <div>
            <dt>Tickets</dt>
            <dd>{ticketCount}</dd>
          </div>
          <div>
            <dt>Unit price</dt>
            <dd>{formatMoney(unitPrice)}</dd>
          </div>
          <div className="seat-summary__total">
            <dt>Total</dt>
            <dd aria-live="polite">{formatMoney(total)}</dd>
          </div>
        </dl>

        {mode === 'pick' && (
          <p className="field__hint">Select up to {MAX_TICKETS} seats in one section.</p>
        )}
        {mode === 'best' && maxQuantity === 0 && <p className="field__hint">This section is sold out.</p>}

        {blockedReason ?? (
          <button
            type="button"
            className="btn btn--accent btn--lg btn--block"
            onClick={onReserve}
            disabled={!canReserve || ticketCount === 0 || busy}
          >
            {busy ? (
              <>
                <Spinner size="sm" label="Reserving" /> Reserving…
              </>
            ) : ticketCount > 0 ? (
              `Reserve ${pluralize(ticketCount, 'seat')}`
            ) : (
              'Reserve seats'
            )}
          </button>
        )}
        <p className="seat-summary__fine">
          <Icon name="lock" size={14} /> Seats are held for 2 minutes while you pay.
        </p>

        {outcomes.length > 0 && <OutcomeList outcomes={outcomes} />}
      </aside>
    </div>
  )
}

function OutcomeList({ outcomes }: { outcomes: ReservationOutcome[] }) {
  return (
    <div className="seat-outcomes" role="status">
      <p className="seat-outcomes__title">Reservation results</p>
      <ul className="seat-outcomes__list">
        {outcomes.map((o, i) => (
          <li key={`${o.label}-${i}`} className={`seat-outcomes__item seat-outcomes__item--${o.result}`}>
            <Icon name={o.result === 'held' ? 'check-circle' : 'alert-circle'} size={16} />
            <span>
              <strong>{o.label}</strong> — {o.message}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
