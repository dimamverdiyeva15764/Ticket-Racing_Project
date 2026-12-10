import { isApiError, NETWORK_ERROR } from '../api/client'

const FRIENDLY_MESSAGES: Record<string, string> = {
  [NETWORK_ERROR]: 'Could not reach TicketRace. Check your connection and try again.',
  SALES_PAUSED: 'Sales are briefly paused. Nothing was changed — please try again in a moment.',
  INVALID_CREDENTIALS: 'That username and password combination is not right.',
  USERNAME_TAKEN: 'That username is already taken. Try another one.',
  TOKEN_EXPIRED: 'Your session has expired. Please sign in again.',
  UNAUTHENTICATED: 'Please sign in to continue.',
  FORBIDDEN: 'Your account is not allowed to do this.',
  NOT_FOUND: 'We could not find what you were looking for.',
  NOT_RELEASABLE: 'These seats can no longer be released — the hold has already ended.',
  NOT_CONFIRMABLE: 'This hold can no longer be paid for — it has most likely expired.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
}

/** User-facing text for any thrown value. Prefers our wording, then the server's. */
export function describeError(error: unknown): string {
  if (isApiError(error)) {
    const friendly = FRIENDLY_MESSAGES[error.code]
    if (friendly) return friendly
    if (error.status === 403) return FRIENDLY_MESSAGES.FORBIDDEN ?? error.message
    if (error.status >= 500) return 'TicketRace is having trouble right now. Please try again shortly.'
    return error.message
  }
  return 'Something went wrong. Please try again.'
}
