const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usdWhole = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})

/** Formats integer cents as `$12.50` (or `$12` when `compact` and the amount is whole). */
export function formatMoney(cents: number, compact = false): string {
  const dollars = cents / 100
  return compact && cents % 100 === 0 ? usdWhole.format(dollars) : usd.format(dollars)
}

const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short' })
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric' })

export const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso))
export const formatDate = (iso: string) => dateFormat.format(new Date(iso))
export const formatTime = (iso: string) => timeFormat.format(new Date(iso))
export const formatShortDateTime = (iso: string) => shortDateTimeFormat.format(new Date(iso))
export const formatMonth = (iso: string) => monthFormat.format(new Date(iso))
export const formatDay = (iso: string) => dayFormat.format(new Date(iso))

/** "1:05" style countdown from milliseconds. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

/** Short, human-friendly form of a UUID booking reference. */
export function shortRef(id: string): string {
  return id.slice(0, 8).toUpperCase()
}
