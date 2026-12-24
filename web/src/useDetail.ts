import { useCallback, useEffect, useState } from 'react'
import { ApiError, getDetail } from './api'
import type { Detail } from './types'

type Loaded = { id: string; detail: Detail | null; error: string; missing: boolean }

export function useDetail(id: string | null) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion(value => value + 1), [])
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getDetail(id, controller.signal).then(detail => {
      if (!controller.signal.aborted) setLoaded({ id, detail, error: '', missing: false })
    }).catch(error => {
      if (controller.signal.aborted) return
      const missing = error instanceof ApiError && error.status === 404
      // A failed refresh keeps the record that is already open.
      setLoaded(previous => previous?.id === id && previous.detail && !missing ? previous : { id, detail: null, error: (error as Error).message, missing })
    })
    return () => controller.abort()
  }, [id, version])
  const current = loaded?.id === id ? loaded : null
  return { detail: current?.detail ?? null, error: current?.error ?? '', missing: current?.missing ?? false, reload }
}
