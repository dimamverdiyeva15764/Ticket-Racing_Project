import { useRef, useState, type KeyboardEvent } from 'react'
import type { Seat } from '../api/types'
import './SeatMap.css'

const SEATS_PER_ROW = 10

interface SeatMapProps {
  seats: Seat[]
  selected: readonly number[]
  onToggle: (seatNo: number) => void
  /** True when the selection limit is reached; unselected seats become inert. */
  limitReached: boolean
  disabled?: boolean
  sectionName: string
}

type SeatView = 'available' | 'held' | 'sold' | 'selected'

function viewOf(seat: Seat, selected: readonly number[]): SeatView {
  if (selected.includes(seat.seat_no)) return 'selected'
  if (seat.status === 'AVAILABLE') return 'available'
  return seat.status === 'HELD' ? 'held' : 'sold'
}

const VIEW_LABEL: Record<SeatView, string> = {
  available: 'available',
  held: 'held by another buyer',
  sold: 'sold',
  selected: 'selected',
}

/**
 * Accessible seat grid. Uses a roving tabindex: Tab enters the map once, arrow
 * keys move between seats, Enter/Space toggles the focused seat.
 */
export function SeatMap({ seats, selected, onToggle, limitReached, disabled, sectionName }: SeatMapProps) {
  const [focusIndex, setFocusIndex] = useState(0)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const rows: Seat[][] = []
  for (let i = 0; i < seats.length; i += SEATS_PER_ROW) rows.push(seats.slice(i, i + SEATS_PER_ROW))
  const activeIndex = Math.min(focusIndex, Math.max(0, seats.length - 1))

  const moveFocus = (index: number) => {
    const clamped = Math.max(0, Math.min(seats.length - 1, index))
    setFocusIndex(clamped)
    buttons.current[clamped]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = {
      ArrowRight: activeIndex + 1,
      ArrowLeft: activeIndex - 1,
      ArrowDown: activeIndex + SEATS_PER_ROW,
      ArrowUp: activeIndex - SEATS_PER_ROW,
      Home: 0,
      End: seats.length - 1,
    }
    const target = moves[event.key]
    if (target === undefined) return
    event.preventDefault()
    moveFocus(target)
  }

  return (
    <div className="seat-map">
      <div className="seat-map__stage" aria-hidden="true">
        Stage
      </div>
      <div
        className="seat-map__grid"
        role="group"
        aria-label={`Seats in section ${sectionName}. Use arrow keys to move between seats.`}
        onKeyDown={onKeyDown}
      >
        {rows.map((row, rowIndex) => (
          <div className="seat-map__row" key={rowIndex}>
            <span className="seat-map__row-label" aria-hidden="true">
              {rowIndex + 1}
            </span>
            {row.map((seat, i) => {
              const index = rowIndex * SEATS_PER_ROW + i
              const view = viewOf(seat, selected)
              const unavailable = view === 'held' || view === 'sold'
              const blocked = disabled || unavailable || (limitReached && view !== 'selected')
              return (
                <button
                  key={seat.seat_no}
                  ref={(el) => {
                    buttons.current[index] = el
                  }}
                  type="button"
                  className={`seat seat--${view}`}
                  tabIndex={index === activeIndex ? 0 : -1}
                  aria-label={`Seat ${seat.seat_no}, ${VIEW_LABEL[view]}`}
                  aria-pressed={view === 'selected'}
                  aria-disabled={blocked || undefined}
                  title={`Seat ${seat.seat_no} · ${VIEW_LABEL[view]}`}
                  onFocus={() => setFocusIndex(index)}
                  onClick={() => {
                    if (!blocked) onToggle(seat.seat_no)
                  }}
                >
                  {seat.seat_no}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

export function SeatLegend() {
  return (
    <ul className="seat-legend" aria-label="Seat map legend">
      <li>
        <span className="seat-legend__swatch seat--available" /> Available
      </li>
      <li>
        <span className="seat-legend__swatch seat--selected" /> Your selection
      </li>
      <li>
        <span className="seat-legend__swatch seat--held" /> Held
      </li>
      <li>
        <span className="seat-legend__swatch seat--sold" /> Sold
      </li>
    </ul>
  )
}
