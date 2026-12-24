import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, browse, getPoints } from './api'
import type { BrowseFilters, BrowseRequest, BrowseResponse, BrowseScope, Point, Snapshot } from './types'

const DEBOUNCE_MS = 200

/** The server rejects a sort that does not fit the scope or the search. */
function validFilters(filters: BrowseFilters, scope: BrowseScope): BrowseFilters {
  const { sort, ...rest } = filters
  const invalid = (sort === 'distance' && scope.kind !== 'nearby') || (sort === 'area' && scope.kind !== 'area') || (sort === 'match' && !filters.q)
  return invalid ? rest : filters
}

function errorText(error: unknown) {
  return error instanceof ApiError ? error.message : 'Inspection data is unavailable. Please try again.'
}

function isSnapshotChange(error: unknown) {
  return error instanceof ApiError && error.status === 409
}

function matchedPoints(points: Point[], mask: string) {
  const bytes = atob(mask)
  return points.filter((_, index) => bytes.charCodeAt(index >> 3) & (1 << (index & 7)))
}

type Loaded = { key: string; page: BrowseResponse }

export function useBrowse(filters: BrowseFilters, scope: BrowseScope) {
  const request: BrowseRequest = { filters: validFilters(filters, scope), ...(scope.kind === 'state' ? {} : { scope }) }
  const key = JSON.stringify(request)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const [more, setMore] = useState<{ key: string; loading: boolean; error: string }>({ key: '', loading: false, error: '' })
  const moreRequest = useRef<AbortController | null>(null)
  const started = useRef(false)
  const refresh = useCallback(() => setAttempt(value => value + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    setFailure(null)
    const timer = setTimeout(() => {
      browse(JSON.parse(key) as BrowseRequest, controller.signal).then(page => {
        if (!controller.signal.aborted) setLoaded({ key, page })
      }).catch(error => {
        if (!controller.signal.aborted) setFailure({ key, message: errorText(error) })
      })
    }, started.current ? DEBOUNCE_MS : 0)
    started.current = true
    return () => { clearTimeout(timer); controller.abort(); moreRequest.current?.abort() }
  }, [key, attempt])

  const current = loaded?.key === key ? loaded.page : null
  const error = failure?.key === key ? failure.message : ''

  function loadMore() {
    if (!current || current.nextOffset === null) return
    moreRequest.current?.abort()
    const controller = new AbortController()
    moreRequest.current = controller
    setMore({ key, loading: true, error: '' })
    browse({ ...request, offset: current.nextOffset, version: current.version, asOf: current.asOf }, controller.signal).then(next => {
      if (controller.signal.aborted) return
      setLoaded({ key, page: { ...next, facilities: [...current.facilities, ...next.facilities] } })
      setMore({ key, loading: false, error: '' })
    }).catch(error => {
      if (controller.signal.aborted) return
      if (isSnapshotChange(error)) refresh()
      setMore({ key, loading: false, error: isSnapshotChange(error) ? '' : errorText(error) })
    })
  }

  const map = useMapMembership(loaded?.page ?? null, refresh)

  return {
    /** The response for exactly this search, or null while it loads or after it fails. */
    current,
    /** The last response received, shown as updating while `current` is null. */
    latest: loaded?.page ?? null,
    error,
    loadMore,
    loadingMore: more.key === key && more.loading,
    loadMoreError: more.key === key ? more.error : '',
    refresh,
    ...map,
  }
}

/** Pairs a response with the point snapshot of the same version before applying its mask. */
function useMapMembership(page: BrowseResponse | null, restart: () => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [pointsError, setPointsError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const fetched = useRef('')
  const restarts = useRef(0)

  const load = useCallback((signal: AbortSignal) => getPoints(signal).then(data => {
    setSnapshot(data)
    setPointsError('')
  }).catch(() => {
    if (!signal.aborted) setPointsError('Map data is unavailable. You can still search the directory.')
  }), [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load, attempt])

  useEffect(() => {
    if (!page || !snapshot) return
    if (page.version === snapshot.version) { restarts.current = 0; return }
    if (fetched.current !== page.version) {
      fetched.current = page.version
      void load(new AbortController().signal)
    } else if (restarts.current++ === 0) restart()
    else setPointsError('Map data is changing. Try again shortly.')
  }, [page, snapshot, load, restart])

  const coherent = useRef<{ points: Point[]; version: string } | null>(null)
  const matched = useMemo(() => page && snapshot && page.version === snapshot.version
    ? { points: matchedPoints(snapshot.points, page.mapMask), version: page.version }
    : null, [page?.version, page?.mapMask, snapshot])
  if (matched) coherent.current = matched

  return {
    snapshot,
    /** Null until a coherent set exists; kept through updates. */
    points: coherent.current?.points ?? null,
    pointsError,
    retryPoints: () => { fetched.current = ''; restarts.current = 0; setPointsError(''); setAttempt(value => value + 1) },
  }
}
