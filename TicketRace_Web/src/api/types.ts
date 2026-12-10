// Types mirror API_CONTRACT.md exactly. Money is always integer cents.

export type Role = 'buyer' | 'organizer'

export const CATEGORIES = [
  'concert',
  'sports',
  'theatre',
  'comedy',
  'conference',
  'festival',
  'other',
] as const
export type Category = (typeof CATEGORIES)[number]

export interface Section {
  section: string
  seat_count: number
  price_cents: number
  available: number
  held: number
  sold: number
}

export interface TicketEvent {
  event_id: string
  name: string
  venue: string | null
  description: string | null
  category: Category | null
  image_url: string | null
  created_by: string
  starts_at: string
  sale_opens_at: string
  sections: Section[]
}

export type SeatStatus = 'AVAILABLE' | 'HELD' | 'SOLD'

export interface Seat {
  seat_no: number
  status: SeatStatus
}

export interface SectionSeats {
  event_id: string
  section: string
  seats: Seat[]
}

export interface NewSection {
  section: string
  seat_count: number
  price_cents: number
}

export interface NewEvent {
  name: string
  venue: string | null
  description: string | null
  category: Category | null
  image_url: string | null
  starts_at: string
  sale_opens_at: string
  sections: NewSection[]
}

export interface CreatedEvent {
  event_id: string
  ranges_split: unknown
}

export type OrderStatus =
  | 'PENDING'
  | 'HELD'
  | 'PAYING'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'UNDER_REVIEW'

export const FINAL_ORDER_STATUSES: readonly OrderStatus[] = [
  'CONFIRMED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
  'UNDER_REVIEW',
]

export type PaymentMethodId = 'pm_card_visa' | 'pm_card_mastercard' | 'pm_card_declined'

export interface Order {
  order_id: string
  status: OrderStatus
  event_id: string
  section: string
  seat_no: number
  expires_at: string | null
  reason: string | null
  amount_cents: number | null
  payment_method: string | null
  created_at: string
  updated_at: string
}

export type PaymentStatus = 'PENDING' | 'AUTHORISED' | 'DECLINED' | 'UNKNOWN' | 'VOIDED'

export interface Payment {
  payment_key: string
  order_id: string
  amount_cents: number
  status: PaymentStatus
  payment_method: string
  created_at: string
  updated_at: string
}

export interface RegisterRequest {
  username: string
  password: string
  role: Role
}

export interface RegisterResponse {
  username: string
  role: Role
}

export interface LoginResponse {
  access_token: string
  token_type: string
  expires_in: number
}

/** Order-creation request: a specific seat, or the best available seat in a section. */
export type HoldRequest =
  | { event_id: string; section: string; seat_no: number }
  | { event_id: string; section: string; best_available: true }

/** Result of a write that can answer 200 (final/held) or 202 (still processing). */
export interface Accepted<T> {
  status: 200 | 201 | 202
  body: T
}
