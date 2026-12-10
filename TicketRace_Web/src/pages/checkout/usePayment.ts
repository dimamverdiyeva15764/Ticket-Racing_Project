import { useCallback, useRef, useState } from 'react'
import { isApiError, ordersApi, pollOrder, POLL_TIMEOUT } from '../../api/client'
import type { Order, PaymentMethodId } from '../../api/types'
import { mapWithConcurrency } from '../../lib/concurrency'
import { describeError } from '../../lib/errors'
import { IdempotencyKeys } from '../../lib/idempotency'

export type PaymentStep = 0 | 1 | 2
export const PAYMENT_STEPS = ['Locking seats', 'Authorising payment', 'Confirming tickets'] as const

export type OutcomeKind =
  | 'confirmed'
  | 'declined'
  | 'expired'
  | 'rejected'
  | 'review'
  | 'cancelled'
  | 'not-confirmable'
  | 'processing'
  | 'error'

export interface PaymentOutcome {
  orderId: string
  /** Latest known order (absent only when the order could not be read at all). */
  order: Order | null
  kind: OutcomeKind
  message: string
}

const MAX_PARALLEL_CONFIRMS = 3

export function classifyOrder(order: Order): Pick<PaymentOutcome, 'kind' | 'message'> {
  switch (order.status) {
    case 'CONFIRMED':
      return { kind: 'confirmed', message: 'Payment approved — ticket confirmed' }
    case 'CANCELLED':
      return order.reason === 'PAYMENT_DECLINED'
        ? { kind: 'declined', message: 'Card declined — the seat was released' }
        : { kind: 'cancelled', message: 'The hold was cancelled' }
    case 'EXPIRED':
      return { kind: 'expired', message: 'The hold expired before payment completed' }
    case 'REJECTED':
      return { kind: 'rejected', message: order.reason ?? 'The order was rejected' }
    case 'UNDER_REVIEW':
      return { kind: 'review', message: 'Payment is under review — we will update your booking' }
    case 'PAYING':
    case 'PENDING':
      return { kind: 'processing', message: 'Payment still processing — check My bookings shortly' }
    case 'HELD':
      return { kind: 'error', message: 'Payment did not start — the seat is still held' }
  }
}

/**
 * Pays for each HELD order: POST /orders/{id}/confirm with its own
 * Idempotency-Key (kept across retries until a final answer), polling
 * GET /orders/{id} every second while the answer is 202 PAYING.
 */
export function usePayment() {
  const keys = useRef(new IdempotencyKeys())
  const inFlight = useRef(false)
  const [step, setStep] = useState<PaymentStep | null>(null)

  const confirmOne = useCallback(
    async (order: Order, method: PaymentMethodId, onAnswered: () => void): Promise<PaymentOutcome> => {
      // One key per (order, payment method): a retry of the same action reuses it, a different card is a new action.
      const action = `confirm:${order.order_id}:${method}`
      try {
        const response = await ordersApi.confirm(order.order_id, method, keys.current.keyFor(action))
        onAnswered()
        let latest = response.body
        if (response.status === 202 || latest.status === 'PAYING') {
          latest = await pollOrder(order.order_id)
        }
        keys.current.settle(action)
        return { orderId: order.order_id, order: latest, ...classifyOrder(latest) }
      } catch (error) {
        onAnswered()
        if (isApiError(error, 'NOT_CONFIRMABLE')) {
          keys.current.settle(action)
          return {
            orderId: order.order_id,
            order,
            kind: 'not-confirmable',
            message: 'This hold can no longer be paid for — it has most likely expired',
          }
        }
        if (isApiError(error, POLL_TIMEOUT)) {
          return { orderId: order.order_id, order, kind: 'processing', message: error.message }
        }
        return { orderId: order.order_id, order, kind: 'error', message: describeError(error) }
      }
    },
    [],
  )

  const pay = useCallback(
    async (orders: Order[], method: PaymentMethodId): Promise<PaymentOutcome[] | null> => {
      if (inFlight.current) return null
      inFlight.current = true
      try {
        // Step 1 — make sure every hold is still ours before charging anything.
        setStep(0)
        const fresh = await Promise.all(orders.map((o) => ordersApi.get(o.order_id)))
        const payable = fresh.filter((o) => o.status === 'HELD')
        const settled: PaymentOutcome[] = fresh
          .filter((o) => o.status !== 'HELD')
          .map((o) => ({ orderId: o.order_id, order: o, ...classifyOrder(o) }))

        // Step 2 — authorise; step 3 starts once the provider answers.
        setStep(1)
        const paid = await mapWithConcurrency(payable, MAX_PARALLEL_CONFIRMS, (o) =>
          confirmOne(o, method, () => setStep(2)),
        )
        setStep(2)
        const byId = new Map([...settled, ...paid].map((r) => [r.orderId, r]))
        return orders.map(
          (o) =>
            byId.get(o.order_id) ?? {
              orderId: o.order_id,
              order: o,
              kind: 'error',
              message: 'No answer for this order',
            },
        )
      } finally {
        inFlight.current = false
        setStep(null)
      }
    },
    [confirmOne],
  )

  return { pay, step }
}
