import { useCallback, useRef, useState } from 'react'
import { isApiError, ordersApi, pollOrder } from '../../api/client'
import type { HoldRequest, Order } from '../../api/types'
import { mapWithConcurrency } from '../../lib/concurrency'
import { describeError } from '../../lib/errors'
import { IdempotencyKeys } from '../../lib/idempotency'

export type ReservationTarget =
  | { kind: 'seat'; seatNo: number }
  | { kind: 'best'; index: number }

export interface ReservationOutcome {
  label: string
  result: 'held' | 'taken' | 'failed'
  message: string
  order?: Order
}

const MAX_PARALLEL_HOLDS = 3

function targetLabel(target: ReservationTarget): string {
  return target.kind === 'seat' ? `Seat ${target.seatNo}` : `Ticket ${target.index + 1}`
}

/**
 * Places one hold (POST /orders) per seat. Each seat is its own user action with
 * its own Idempotency-Key, kept until the server gives a definitive answer so a
 * retry after a network failure can never create a second hold.
 */
export function useReservation(eventId: string, section: string) {
  const keys = useRef(new IdempotencyKeys())
  const [busy, setBusy] = useState(false)
  const [outcomes, setOutcomes] = useState<ReservationOutcome[]>([])

  const holdOne = useCallback(
    async (target: ReservationTarget): Promise<ReservationOutcome> => {
      const action =
        target.kind === 'seat'
          ? `${eventId}:${section}:seat:${target.seatNo}`
          : `${eventId}:${section}:best:${target.index}`
      const body: HoldRequest =
        target.kind === 'seat'
          ? { event_id: eventId, section, seat_no: target.seatNo }
          : { event_id: eventId, section, best_available: true }
      const fallbackLabel = targetLabel(target)

      try {
        const response = await ordersApi.hold(body, keys.current.keyFor(action))
        let order = response.body
        if (response.status === 202 || order.status === 'PENDING') {
          order = await pollOrder(order.order_id, { until: (o) => o.status !== 'PENDING' })
        }
        keys.current.settle(action)
        const label = `Seat ${order.seat_no}`
        if (order.status === 'HELD') {
          return { label, result: 'held', message: 'Held for you', order }
        }
        return {
          label: target.kind === 'seat' ? label : fallbackLabel,
          result: 'failed',
          message: order.reason ?? 'The seat could not be held.',
          order,
        }
      } catch (error) {
        if (isApiError(error, 'SEAT_UNAVAILABLE')) {
          keys.current.settle(action)
          return {
            label: fallbackLabel,
            result: 'taken',
            message:
              target.kind === 'seat'
                ? 'Taken by someone else a moment ago'
                : 'No seats left in this section',
          }
        }
        // Network failure / still paused: keep the key so "Reserve" again is a safe retry.
        return { label: fallbackLabel, result: 'failed', message: describeError(error) }
      }
    },
    [eventId, section],
  )

  const reserve = useCallback(
    async (targets: ReservationTarget[]): Promise<ReservationOutcome[]> => {
      setBusy(true)
      setOutcomes([])
      try {
        const results = await mapWithConcurrency(targets, MAX_PARALLEL_HOLDS, holdOne)
        setOutcomes(results)
        return results
      } finally {
        setBusy(false)
      }
    },
    [holdOne],
  )

  const clearOutcomes = useCallback(() => setOutcomes([]), [])

  return { reserve, busy, outcomes, clearOutcomes }
}
