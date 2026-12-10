import { useEffect, useRef, useState } from 'react'

/** Calls `callback` every `ms` while the tab is visible. Pass `null` to pause. */
export function useInterval(callback: () => void, ms: number | null) {
  const saved = useRef(callback)
  saved.current = callback

  useEffect(() => {
    if (ms === null) return
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') saved.current()
    }, ms)
    return () => window.clearInterval(id)
  }, [ms])
}

/** Current time, re-rendered every `ms` (for countdowns). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return now
}

/** Sets document.title while the component is mounted. */
export function useDocumentTitle(title: string | null) {
  useEffect(() => {
    if (title === null) return
    document.title = title ? `${title} · TicketRace` : 'TicketRace — Live events, booked in seconds'
  }, [title])
}
