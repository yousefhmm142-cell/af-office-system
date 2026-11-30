import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'

// The last answer for each address, kept while the app is open: going back to a page shows it at once
// and refreshes it quietly. Emptied when someone signs out.
const cache = new Map<string, unknown>()
export const clearLoadCache = () => cache.clear()
const remember = (path: string, value: unknown) => {
  cache.delete(path)
  cache.set(path, value)
  if (cache.size > 60) cache.delete(cache.keys().next().value as string)
}

/** Fetch once, with loading and error states, and a reload() after changes. */
export function useLoad<T>(path: string | null) {
  const [data, setDataState] = useState<T | null>(() => (path && cache.has(path) ? (cache.get(path) as T) : null))
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const request = useRef(0)
  const [loadedPath, setLoadedPath] = useState<string | null>(() => (path && cache.has(path) ? path : null))

  const reload = useCallback(async () => {
    if (!path) return
    const id = ++request.current
    setLoading(true)
    try {
      const result = await api<T>(path)
      if (id !== request.current) return
      remember(path, result)
      setLoadedPath(path)
      setDataState(result)
      setError(null)
    } catch (e) {
      if (id === request.current) {
        setLoadedPath(path)
        setError(e instanceof ApiError ? e.message : 'حدث خطأ.')
      }
    } finally {
      if (id === request.current) setLoading(false)
    }
  }, [path])

  useEffect(() => {
    if (path && cache.has(path)) { setDataState(cache.get(path) as T); setLoadedPath(path) } else setDataState(null)
    setError(null)
    void reload()
    return () => { request.current++ }
  }, [reload]) // eslint-disable-line react-hooks/exhaustive-deps

  const setData = useCallback((v: T | null | ((prev: T | null) => T | null)) => {
    setDataState((prev) => {
      const next = typeof v === 'function' ? (v as (p: T | null) => T | null)(prev) : v
      if (path) { if (next === null) cache.delete(path); else remember(path, next) }
      return next
    })
  }, [path])

  const current = !!path && loadedPath === path
  return { data: current ? data : null, error: current ? error : null, loading: !!path && (!current || loading), reload, setData }
}
