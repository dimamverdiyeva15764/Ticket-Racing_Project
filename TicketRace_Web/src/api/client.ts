import { sessionStore } from '../auth/session'
import type {
  Accepted,
  CreatedEvent,
  HoldRequest,
  LoginResponse,
  NewEvent,
  Order,
  Payment,
  PaymentMethodId,
  RegisterRequest,
  RegisterResponse,
  SectionSeats,
  TicketEvent,
} from './types'
import { FINAL_ORDER_STATUSES } from './types'

const API_BASE = '/api'

/** Error codes produced by the client itself (never sent by the server). */
export const NETWORK_ERROR = 'NETWORK_ERROR'
export const POLL_TIMEOUT = 'POLL_TIMEOUT'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId: string | null

  constructor(status: number, code: string, message: string, requestId: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.requestId = requestId
  }
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code)
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

type UnauthorizedHandler = () => void
let onUnauthorized: UnauthorizedHandler = () => {
  window.location.assign('/login?reason=expired')
}

/** The router installs a handler so the redirect keeps SPA state (toasts, history). */
export function setUnauthorizedHandler(handler: UnauthorizedHandler) {
  onUnauthorized = handler
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE'
  body?: unknown
  idempotencyKey?: string
  signal?: AbortSignal
}

const SESSION_END_CODES = new Set(['TOKEN_EXPIRED', 'UNAUTHENTICATED'])
const RETRY_DELAYS_MS = [600, 1500]

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function toApiError(status: number, body: unknown): ApiError {
  if (body && typeof body === 'object') {
    const { error, message, request_id } = body as Record<string, unknown>
    if (typeof error === 'string') {
      return new ApiError(
        status,
        error,
        typeof message === 'string' && message ? message : error,
        typeof request_id === 'string' ? request_id : null,
      )
    }
  }
  return new ApiError(status, `HTTP_${status}`, `The server answered with status ${status}.`)
}

async function sendOnce<T>(path: string, options: RequestOptions): Promise<Accepted<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const session = sessionStore.get()
  if (session) headers.Authorization = `Bearer ${session.token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    })
  } catch (error) {
    if (isAbortError(error)) throw error
    throw new ApiError(0, NETWORK_ERROR, 'Could not reach TicketRace. Check your connection and try again.')
  }

  const body = await parseBody(response)
  if (!response.ok) {
    const apiError = toApiError(response.status, body)
    // Only end the session this request was sent with: a late 401 must not log out a newer session,
    // and parallel 401s end it once (end() clears the stored token, so later ones no longer match).
    if (
      response.status === 401 &&
      session &&
      sessionStore.get()?.token === session.token &&
      SESSION_END_CODES.has(apiError.code)
    ) {
      sessionStore.end('unauthorized')
      onUnauthorized()
    }
    throw apiError
  }
  return { status: response.status as Accepted<T>['status'], body: body as T }
}

/**
 * Single entry point for every HTTP call. Write operations that carry an
 * Idempotency-Key are retried with the *same* key on network failures and on
 * 503 SALES_PAUSED, which the contract defines as "nothing changed, retry".
 */
async function request<T>(path: string, options: RequestOptions = {}): Promise<Accepted<T>> {
  const retryable = options.idempotencyKey !== undefined
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendOnce<T>(path, options)
    } catch (error) {
      const transient =
        isApiError(error, NETWORK_ERROR) || isApiError(error, 'SALES_PAUSED')
      const delay = RETRY_DELAYS_MS[attempt]
      if (!retryable || !transient || delay === undefined) throw error
      await wait(delay, options.signal)
    }
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await request<T>(path, { signal })).body
}

// ---------------------------------------------------------------- auth

export const authApi = {
  register: (body: RegisterRequest) =>
    request<RegisterResponse>('/auth/register', { method: 'POST', body }).then((r) => r.body),

  login: (username: string, password: string) =>
    request<LoginResponse>('/auth/login', { method: 'POST', body: { username, password } }).then(
      (r) => r.body,
    ),
}

// ---------------------------------------------------------------- events

export const eventsApi = {
  list: (signal?: AbortSignal) => getJson<TicketEvent[]>('/events', signal),

  get: (eventId: string, signal?: AbortSignal) =>
    getJson<TicketEvent>(`/events/${encodeURIComponent(eventId)}`, signal),

  seats: (eventId: string, section: string, signal?: AbortSignal) =>
    getJson<SectionSeats>(
      `/events/${encodeURIComponent(eventId)}/seats?section=${encodeURIComponent(section)}`,
      signal,
    ),

  create: (body: NewEvent) =>
    request<CreatedEvent>('/events', { method: 'POST', body }).then((r) => r.body),
}

// ---------------------------------------------------------------- orders

export const ordersApi = {
  /** 200 → HELD, 202 → PENDING (poll), 409 SEAT_UNAVAILABLE is thrown. */
  hold: (body: HoldRequest, idempotencyKey: string, signal?: AbortSignal) =>
    request<Order>('/orders', { method: 'POST', body, idempotencyKey, signal }),

  list: (signal?: AbortSignal) => getJson<Order[]>('/orders', signal),

  get: (orderId: string, signal?: AbortSignal) =>
    getJson<Order>(`/orders/${encodeURIComponent(orderId)}`, signal),

  release: (orderId: string, idempotencyKey: string) =>
    request<Order>(`/orders/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
      idempotencyKey,
    }).then((r) => r.body),

  /** 200 → CONFIRMED / CANCELLED / EXPIRED, 202 → PAYING (poll). */
  confirm: (orderId: string, paymentMethod: PaymentMethodId, idempotencyKey: string) =>
    request<Order>(`/orders/${encodeURIComponent(orderId)}/confirm`, {
      method: 'POST',
      body: { payment_method: paymentMethod },
      idempotencyKey,
    }),
}

interface PollOptions {
  /** Stop when this returns true. Defaults to "status is final". */
  until?: (order: Order) => boolean
  intervalMs?: number
  timeoutMs?: number
  signal?: AbortSignal
}

/** Polls GET /orders/{id} every second (by default) until the order settles. */
export async function pollOrder(orderId: string, options: PollOptions = {}): Promise<Order> {
  const {
    until = (o) => FINAL_ORDER_STATUSES.includes(o.status),
    intervalMs = 1000,
    timeoutMs = 30_000,
    signal,
  } = options
  const deadline = Date.now() + timeoutMs
  for (;;) {
    await wait(intervalMs, signal)
    let order: Order | null = null
    try {
      order = await ordersApi.get(orderId, signal)
    } catch (error) {
      // A transient blip while polling says nothing about the order: keep polling until the deadline.
      // Only answers that cannot change by waiting are final.
      if (isAbortError(error) || (error instanceof ApiError && [401, 403, 404].includes(error.status))) throw error
    }
    if (order && until(order)) return order
    if (Date.now() >= deadline) {
      throw new ApiError(0, POLL_TIMEOUT, 'This is taking longer than usual. Check My bookings in a moment.')
    }
  }
}

// ---------------------------------------------------------------- payments

export const paymentsApi = {
  list: (signal?: AbortSignal) => getJson<Payment[]>('/payments', signal),
}
