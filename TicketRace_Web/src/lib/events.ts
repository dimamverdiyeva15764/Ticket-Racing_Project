import type { TicketEvent } from '../api/types'

export interface Inventory {
  total: number
  available: number
  held: number
  sold: number
}

export function inventoryOf(event: TicketEvent): Inventory {
  return event.sections.reduce<Inventory>(
    (acc, s) => ({
      total: acc.total + s.seat_count,
      available: acc.available + s.available,
      held: acc.held + s.held,
      sold: acc.sold + s.sold,
    }),
    { total: 0, available: 0, held: 0, sold: 0 },
  )
}

/** Lowest ticket price, preferring sections that still have seats. */
export function lowestPrice(event: TicketEvent): number | null {
  const withSeats = event.sections.filter((s) => s.available > 0)
  const pool = withSeats.length > 0 ? withSeats : event.sections
  if (pool.length === 0) return null
  return Math.min(...pool.map((s) => s.price_cents))
}

export const isPast = (event: TicketEvent, now = Date.now()) =>
  new Date(event.starts_at).getTime() < now

export const salesOpen = (event: TicketEvent, now = Date.now()) =>
  new Date(event.sale_opens_at).getTime() <= now

export type AvailabilityLevel = 'sold-out' | 'few' | 'good'

/** "Few left" when 20 % or fewer (and at most 10) seats remain. */
export function availabilityLevel(available: number, total: number): AvailabilityLevel {
  if (available <= 0) return 'sold-out'
  if (available <= Math.max(1, Math.min(10, Math.ceil(total * 0.2)))) return 'few'
  return 'good'
}

export const byStartsAt = (a: TicketEvent, b: TicketEvent) =>
  new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()
