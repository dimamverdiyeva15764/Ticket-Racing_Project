import type { OrderStatus, PaymentStatus } from '../api/types'

type Tone = 'brand' | 'success' | 'danger' | 'warning' | 'info' | 'neutral'

const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pending', tone: 'info' },
  HELD: { label: 'Held', tone: 'warning' },
  PAYING: { label: 'Processing payment', tone: 'info' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  UNDER_REVIEW: { label: 'Under review', tone: 'brand' },
}

const PAYMENT_STATUS: Record<PaymentStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pending', tone: 'info' },
  AUTHORISED: { label: 'Authorised', tone: 'success' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  UNKNOWN: { label: 'Unknown', tone: 'warning' },
  VOIDED: { label: 'Voided', tone: 'neutral' },
}

function badgeClass(tone: Tone) {
  return tone === 'neutral' ? 'badge' : `badge badge--${tone}`
}

export function orderStatusLabel(status: OrderStatus): string {
  return ORDER_STATUS[status]?.label ?? status
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const info = ORDER_STATUS[status] ?? { label: status, tone: 'neutral' as const }
  return <span className={badgeClass(info.tone)}>{info.label}</span>
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const info = PAYMENT_STATUS[status] ?? { label: status, tone: 'neutral' as const }
  return <span className={badgeClass(info.tone)}>{info.label}</span>
}
