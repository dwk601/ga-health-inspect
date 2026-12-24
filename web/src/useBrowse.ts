import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, browse, getPoints } from './api'
import type { BrowseFilters, BrowseRequest, BrowseResponse, BrowseScope, Point, Snapshot } from './types'

const DEBOUNCE_MS = 200
const FOLLOW_UP_MS = 5000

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

/** Asks once more after a stale answer, when a rebuild may have finished. Only a fresh answer allows another. */
function useStaleFollowUp(answer: { stale: boolean } | null, ask: (signal: AbortSignal) => void) {
  const asked = useRef(false)
  const latest = useRef(ask)
  latest.current = ask
  useEffect(() => {
    if (!answer) return
    if (!answer.stale) { asked.current = false; return }
    if (asked.current) return
    const controller = new AbortController()
    const timer = setTimeout(() => { asked.current = true; latest.current(controller.signal) }, FOLLOW_UP_MS)
    return () => { clearTimeout(timer); controller.abort() }
  }, [answer])
}

type Loaded = { key: string; page: BrowseResponse }

function sameListing(a: BrowseResponse, b: BrowseResponse) {
  return a.version === b.version && a.asOf === b.asOf
}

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

  /** Starts the list over, so rows still loading for the page it replaces are cancelled. */
  const replacePage = useCallback((next: Loaded) => {
    moreRequest.current?.abort()
    setMore({ key: next.key, loading: false, error: '' })
    setLoaded(next)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setFailure(null)
    setMore({ key, loading: false, error: '' })
    const timer = setTimeout(() => {
      browse(JSON.parse(key) as BrowseRequest, controller.signal).then(page => {
        if (!controller.signal.aborted) replacePage({ key, page })
      }).catch(error => {
        if (!controller.signal.aborted) setFailure({ key, message: errorText(error) })
      })
    }, started.current ? DEBOUNCE_MS : 0)
    started.current = true
    return () => { clearTimeout(timer); controller.abort(); moreRequest.current?.abort() }
  }, [key, attempt, replacePage])

  const current = loaded?.key === key ? loaded.page : null
  const error = failure?.key === key ? failure.message : ''

  // A failed follow-up changes nothing: the stale answer and its notice stay.
  useStaleFollowUp(current, signal => {
    browse(request, signal).then(page => {
      if (signal.aborted || !current) return
      if (!sameListing(page, current)) { replacePage({ key, page }); return }
      setLoaded(latest => latest?.key === key && sameListing(latest.page, page)
        ? { key, page: { ...page, facilities: latest.page.facilities, nextOffset: latest.page.nextOffset } }
        : latest)
    }).catch(() => {})
  })

  function loadMore() {
    if (!current || current.nextOffset === null) return
    moreRequest.current?.abort()
    const controller = new AbortController()
    moreRequest.current = controller
    setMore({ key, loading: true, error: '' })
    browse({ ...request, offset: current.nextOffset, version: current.version, asOf: current.asOf }, controller.signal).then(next => {
      if (controller.signal.aborted) return
      setLoaded(latest => {
        if (latest?.key !== key || !sameListing(latest.page, current) || latest.page.nextOffset !== current.nextOffset) return latest
        // A follow-up that answered meanwhile knows better whether the data is stale.
        const newest = latest.page === current ? next : latest.page
        return { key, page: { ...newest, facilities: [...latest.page.facilities, ...next.facilities], nextOffset: next.nextOffset } }
      })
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

/** Two attempts, one for each side, before a version mismatch is reported instead of chased. */
const SYNC_ATTEMPTS = 2

/** Pairs a response with the point snapshot of the same version before applying its mask. */
function useMapMembership(page: BrowseResponse | null, restart: () => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [pointsError, setPointsError] = useState('')
  const request = useRef<AbortController | null>(null)
  const attempts = useRef(0)

  const load = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    getPoints(controller.signal).then(data => {
      if (controller.signal.aborted) return
      setSnapshot(data)
      setPointsError('')
    }).catch(() => {
      if (!controller.signal.aborted) setPointsError('Map data is unavailable. You can still search the directory.')
    })
  }, [])

  useEffect(() => {
    load()
    return () => request.current?.abort()
  }, [load])

  // While the directory is stale too, its own follow-up brings the map along.
  useStaleFollowUp(page && !page.stale ? snapshot : null, signal => {
    getPoints(signal).then(data => { if (!signal.aborted) setSnapshot(data) }).catch(() => {})
  })

  useEffect(() => {
    if (!page || !snapshot) return
    if (page.version === snapshot.version) { attempts.current = 0; setPointsError(''); return }
    if (attempts.current++ >= SYNC_ATTEMPTS) setPointsError('Map data is changing. Try again shortly.')
    else if (snapshot.generatedAt && Date.parse(snapshot.generatedAt) > Date.parse(page.generatedAt)) restart()
    else load()
  }, [page, snapshot, load, restart])

  const coherent = useRef<{ points: Point[]; version: string } | null>(null)
  const matched = useMemo(() => page && snapshot && page.version === snapshot.version
    ? { points: matchedPoints(snapshot.points, page.mapMask), version: page.version }
    : null, [page?.version, page?.mapMask, snapshot])
  if (matched) coherent.current = matched

  /** The points endpoint checks the source for newer data at once; a newer snapshot then restarts the directory. */
  const revalidate = useCallback(() => {
    attempts.current = 0
    setPointsError('')
    load()
  }, [load])

  return {
    snapshot,
    /** Null until a coherent set exists; kept through updates. */
    points: coherent.current?.points ?? null,
    /** The points shown belong to an older version than the directory. */
    pointsUpdating: !!page && !matched && !!coherent.current && !pointsError,
    pointsError,
    revalidate,
  }
}
