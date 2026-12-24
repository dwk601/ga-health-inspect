import { useCallback, useEffect, useState } from 'react'
import { ApiError, getDetail } from './api'
import type { Detail } from './types'

const REFRESH_FAILED = 'This place could not be refreshed. What you see may be out of date.'

type Loaded = { id: string; detail: Detail | null; error: string; missing: boolean }

export function useDetail(id: string | null) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion(value => value + 1), [])
  // Leaving a place forgets its record, so opening it again never stands on an earlier answer.
  useEffect(() => () => setLoaded(null), [id])
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getDetail(id, controller.signal).then(detail => {
      if (!controller.signal.aborted) setLoaded({ id, detail, error: '', missing: false })
    }).catch(error => {
      if (controller.signal.aborted) return
      const missing = error instanceof ApiError && error.status === 404
      // A failed refresh keeps the open record, and any draft beside it.
      setLoaded(previous => previous?.detail && !missing ? { ...previous, error: REFRESH_FAILED } : { id, detail: null, error: (error as Error).message, missing })
    })
    return () => controller.abort()
  }, [id, version])
  const current = loaded?.id === id ? loaded : null
  return { detail: current?.detail ?? null, error: current?.error ?? '', missing: current?.missing ?? false, reload }
}
