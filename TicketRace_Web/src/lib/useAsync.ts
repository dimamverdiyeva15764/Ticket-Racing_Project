import { useCallback, useEffect, useRef, useState } from 'react'
import { isAbortError } from '../api/client'

export interface AsyncState<T> {
  data: T | undefined
  error: unknown
  loading: boolean
  /** True while a silent (background) reload is in flight. */
  refreshing: boolean
  /** Re-runs the loader. `silent` keeps current data visible (background refresh). */
  reload: (silent?: boolean) => void
}

/**
 * Runs an abortable loader whenever `deps` change. Stale responses are
 * discarded, and requests are aborted when the component unmounts. `deps`
 * are supplied by the caller, like the dependency list of useEffect.
 */
export function useAsync<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [tick, setTick] = useState(0)
  const silentRef = useRef(false)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  useEffect(() => {
    const controller = new AbortController()
    if (!silentRef.current) {
      setData(undefined)
      setLoading(true)
      setError(null)
    }
    silentRef.current = false
    loaderRef
      .current(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setData(result)
        setError(null)
        setLoading(false)
        setRefreshing(false)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return
        setError(err)
        setLoading(false)
        setRefreshing(false)
      })
    return () => controller.abort()
  }, [...deps, tick])

  const reload = useCallback((silent = false) => {
    silentRef.current = silent
    if (silent) setRefreshing(true)
    setTick((t) => t + 1)
  }, [])

  return { data, error, loading, refreshing, reload }
}
