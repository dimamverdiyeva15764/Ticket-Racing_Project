import { eventsApi, ordersApi } from '../../api/client'
import type { Order, TicketEvent } from '../../api/types'

const MAX_ORDERS = 20

export interface CheckoutData {
  orders: Order[]
  events: Map<string, TicketEvent>
}

/** Price actually charged when known, otherwise the section's list price. */
export function unitPriceOf(order: Order, events: Map<string, TicketEvent>): number | null {
  if (order.amount_cents !== null) return order.amount_cents
  const section = events.get(order.event_id)?.sections.find((s) => s.section === order.section)
  return section ? section.price_cents : null
}

export function parseOrderIds(raw: string | null): string[] {
  if (!raw) return []
  const ids = raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^[0-9a-fA-F-]{8,64}$/.test(id))
  return [...new Set(ids)].slice(0, MAX_ORDERS)
}

export async function loadCheckout(ids: string[], signal: AbortSignal): Promise<CheckoutData> {
  const orders = await Promise.all(ids.map((id) => ordersApi.get(id, signal)))
  const eventIds = [...new Set(orders.map((o) => o.event_id))]
  const events = await Promise.all(eventIds.map((id) => eventsApi.get(id, signal)))
  return { orders, events: new Map(events.map((e) => [e.event_id, e])) }
}

