import { availabilityLevel } from '../lib/events'
import './AvailabilityBar.css'

interface AvailabilityBarProps {
  available: number
  total: number
  compact?: boolean
}

export function AvailabilityBar({ available, total, compact }: AvailabilityBarProps) {
  const level = availabilityLevel(available, total)
  const percent = total > 0 ? Math.round((available / total) * 100) : 0
  const label =
    level === 'sold-out'
      ? 'Sold out'
      : level === 'few'
        ? `Few left · ${available} of ${total}`
        : `${available} of ${total} left`

  return (
    <div className={`availability availability--${level}${compact ? ' availability--compact' : ''}`}>
      <div
        className="availability__track"
        role="meter"
        aria-label="Seats left"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={available}
        aria-valuetext={label}
      >
        <span className="availability__fill" style={{ width: `${percent}%` }} />
      </div>
      <span className="availability__label">{label}</span>
    </div>
  )
}
