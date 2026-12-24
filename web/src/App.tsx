import { Component, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { RecordModel } from 'pocketbase'
import { LocateFixed, Moon, Search, Sun, X } from 'lucide-react'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { Toggle, ToggleGroup } from '@ui-sdk/react/toggle'
import { Toast, ToastClose, ToastRegion, ToastTitle, ToastAction } from '@ui-sdk/react/toast'
import { LIST_LIMIT, toPoint, useNearby } from './useNearby'
import { SavedPlaces } from './SavedPlaces'
import { COMPARE_LIMIT, useSaved, type SavedStore } from './useSaved'
import { pb, getPoints, getDetail, search, refreshAuth } from './api'
import { MapFailure } from './MapFailure'
import { FacilityList } from './FacilityList'
import { FacilityDetail } from './FacilityDetail'
import { FacilityCompare } from './FacilityCompare'
import { DiscoveryFilters } from './DiscoveryFilters'
import { AIUsageProvider } from './AIUsage'
import { AccountLink } from './AccountLink'
import type { Detail, Facility, MapArea, Snapshot, SearchFilters, SearchIntent, ComparisonSelection } from './types'

const createMapView = () => lazy(async () => {
  const { setWorkerUrl } = await import('maplibre-gl')
  setWorkerUrl(workerUrl)
  const { MapView } = await import('./MapView')
  return { default: MapView }
})

const createAuthPanel = () => lazy(() => import('./AuthPanel').then(({ AuthPanel }) => ({ default: AuthPanel })))

function AuthImportFallback({ failed = false, onClose, onRetry }: { failed?: boolean; onClose: () => void; onRetry?: () => void }) {
  return <section className="auth-panel" aria-labelledby="auth-loading-title">
    <div className="section-heading"><h2 id="auth-loading-title">Sign in</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close" autoFocus><X size={18} /></button></div>
    <p role={failed ? 'alert' : 'status'}>{failed ? 'Could not load sign in. Try again.' : 'Loading sign in…'}</p>
    {failed && <button type="button" className="primary block" onClick={onRetry}>Try again</button>}
  </section>
}

class AuthImportBoundary extends Component<{ children: ReactNode; onClose: () => void; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <AuthImportFallback failed onClose={this.props.onClose} onRetry={this.props.onRetry} /> : this.props.children }
}

class MapImportBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <MapFailure onRetry={this.props.onRetry} /> : this.props.children }
}

function comparisonFromURL() {
  return [...new Set((new URLSearchParams(location.search).get('compare') ?? '').split(',').filter(id => id && id.length <= 500 && !id.includes('\u0000')))].slice(0, COMPARE_LIMIT)
}

function selectedFromURL() {
  const match = location.pathname.match(/^\/facilities\/(.+)$/)
  try { return match ? decodeURIComponent(match[1]) : null } catch { return null }
}

function useMapData() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [mapMessage, setMapMessage] = useState('')
  const [pointsVersion, setPointsVersion] = useState(0)
  const [pointsLoading, setPointsLoading] = useState(true)

  useEffect(() => {
    setPointsLoading(true)
    getPoints().then(data => {
      setSnapshot(data)
      const generated = data.generatedAt && !Number.isNaN(Date.parse(data.generatedAt)) ? ` from ${new Date(data.generatedAt).toLocaleString()}` : ''
      setMapMessage(data.stale ? `Showing an older map snapshot${generated} because the inspection source is unavailable.` : '')
    }).catch(error => setMapMessage(error.message)).finally(() => setPointsLoading(false))
  }, [pointsVersion])
  return { snapshot, mapMessage, pointsLoading, retryPoints: () => setPointsVersion(v => v + 1) }
}

function useStatewideSearch(query: string, permit: string, sort: string, paused: boolean, filters: SearchFilters) {
  const [facilities, setFacilities] = useState<Facility[]>([])
  const [searchMessage, setSearchMessage] = useState('')
  const [searching, setSearching] = useState(true)
  useEffect(() => {
    if (paused) return
    const controller = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      search(query, permit, sort, controller.signal, filters).then(data => {
        setFacilities(data.facilities)
        setSearchMessage('')
        setSearching(false)
      }).catch(error => {
        if (error.name === 'AbortError') return
        setSearchMessage(error.message)
        setSearching(false)
      })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, permit, sort, paused, filters])

  return { facilities, searchMessage, searching }
}

function BrandMark() {
  return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
    <mask id="brand-mark-check"><rect width="24" height="24" fill="#fff" /><path d="m8.6 9.6 2.4 2.4 4.4-4.6" fill="none" stroke="#000" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></mask>
    <path mask="url(#brand-mark-check)" fill="currentColor" d="M12 1.75a7.75 7.75 0 0 0-7.75 7.75c0 5.6 6.4 11.9 7.05 12.53a1 1 0 0 0 1.4 0c.65-.63 7.05-6.93 7.05-12.53A7.75 7.75 0 0 0 12 1.75Z" />
  </svg>
}

function Header({ theme, toggleTheme, user, auth, setAuth, home, accountRef, saved, openSaved }: {
  saved: SavedStore; openSaved: () => void
  theme: 'light' | 'dark'; toggleTheme: () => void; user: RecordModel | null
  auth: boolean; setAuth: (value: boolean) => void; home: () => void; accountRef: React.RefObject<HTMLButtonElement | null>
}) {
  return <header className="topbar">
    <a href="/" className="brand" onClick={e => { e.preventDefault(); home() }}>
      <span className="brand-icon"><BrandMark /></span>
      <span>GA <b>Inspect</b><small>by gongu</small></span>
    </a>
    <div className="header-actions">
      <button onClick={openSaved}>Saved ({saved.entries.length})</button>
      <button className="icon-button" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
      {user ? <><span className="user-name">{user.name}</span><button ref={accountRef} onClick={() => pb.authStore.clear()}>Sign out</button></> : <button ref={accountRef} className="primary" aria-expanded={auth} onClick={() => setAuth(!auth)}>Sign in</button>}
    </div>
  </header>
}

const RESULT_LIMIT = 100

function resultSummary(count: number, searching: boolean, sort: string) {
  if (searching) return 'Searching…'
  if (count >= RESULT_LIMIT && sort) return `${sort === 'score-asc' ? 'Lowest' : 'Top'} ${RESULT_LIMIT} by inspection score`
  if (count >= RESULT_LIMIT) return `First ${RESULT_LIMIT} facilities, refine to narrow`
  return `${count} ${count === 1 ? 'facility' : 'facilities'}`
}

type Nearby = ReturnType<typeof useNearby>

function nearbyStatus(nearby: Nearby, snapshot: Snapshot | null, pointsLoading: boolean, permit: string, area: MapArea | null) {
  const accuracy = nearby.origin && nearby.origin.accuracy > 1000 ? ' Your location is approximate; results may be less precise.' : ''
  if (nearby.locating) return { text: 'Finding your location…', error: false }
  if (nearby.error) return { text: nearby.error, error: true }
  if (!snapshot) return { text: pointsLoading ? 'Loading map data…' : 'Map data is unavailable.', error: !pointsLoading }
  if (nearby.loading) return { text: `Loading place details…${accuracy}`, error: false }
  if (nearby.lookupError) return { text: `${nearby.lookupError}${accuracy}`, error: true }
  if (area) {
    const missing = nearby.missing ? ` ${nearby.missing} ${nearby.missing === 1 ? 'place is' : 'places are'} missing details.` : ''
    const shown = nearby.candidates.length
    return { text: nearby.areaCount > shown ? `Showing ${shown} of ${nearby.areaCount} places spread across this area.${missing}` : nearby.areaCount ? `${nearby.areaCount} ${nearby.areaCount === 1 ? 'place' : 'places'} in this area.${missing}` : 'No places in this map area.', error: false }
  }
  if (!nearby.candidates.length) return { text: `No places found within ${nearby.radius} miles${permit ? ' for this type' : ''}.${accuracy}`, error: false }
  const missing = nearby.missing ? ` ${nearby.missing} nearby ${nearby.missing === 1 ? 'place is' : 'places are'} missing details and not shown.` : ''
  return { text: `${nearby.facilities.length} nearby ${nearby.facilities.length === 1 ? 'place' : 'places'} shown.${missing}${accuracy}`, error: false }
}

function NearbyStatus({ status }: { status: ReturnType<typeof nearbyStatus> }) {
  return <p>{status.text}</p>
}

function NearbyResults({ nearby, facilities, snapshot, pointsLoading, status, restoreId, onRestored, select, startNearby, leave, retryPoints, focusNear, area, comparison }: {
  comparison: ComparisonSelection
  nearby: Nearby; facilities: Facility[]; snapshot: Snapshot | null; pointsLoading: boolean; status: ReturnType<typeof nearbyStatus>; area: boolean
  restoreId: string | null; onRestored: () => void; select: (id: string) => void; startNearby: () => void; leave: () => void; retryPoints: () => void; focusNear: () => void
}) {
  const retry = (action: () => void) => { focusNear(); action() }
  function results() {
    if (nearby.error) return <div className="empty">{nearby.canLocate && <button onClick={() => retry(startNearby)}>Try again</button>} <button onClick={leave}>Browse all Georgia</button></div>
    if (!nearby.locating && !snapshot && !pointsLoading) return <div className="empty"><button onClick={() => retry(retryPoints)}>Retry map data</button></div>
    if (nearby.loading) return <div className="nearby-loading">{nearby.candidates.map(c => <div key={c.point.id} className="loading-row" aria-hidden="true" />)}</div>
    if (nearby.lookupError) return <div className="empty"><button onClick={() => retry(nearby.retry)}>Try again</button></div>
    if (snapshot && !nearby.locating && !nearby.candidates.length) return <div className="empty"><button onClick={leave}>Search all Georgia</button></div>
    if (nearby.facilities.length) return <>
      <FacilityList comparison={comparison} facilities={facilities} distances={nearby.origin ? nearby.distances : undefined} restoreId={restoreId} onRestored={onRestored} onSelect={select} />
      {area && (nearby.loadingMore || nearby.areaCount > nearby.candidates.length) && <div className="show-more"><button onClick={nearby.showMore} disabled={nearby.loadingMore}>{nearby.loadingMore ? 'Loading…' : `Show ${Math.min(LIST_LIMIT, nearby.areaCount - nearby.candidates.length)} more`}</button></div>}
    </>
    return null
  }
  return <>
    <p className="nearby-description">{area ? 'Places visible in the map area. Distances are straight-line, not travel distances.' : `Within ${nearby.radius} miles, up to ${LIST_LIMIT} places. Distances are straight-line, not travel distances.`}</p>
    <div className="nearby-status"><NearbyStatus status={status} /></div>
    {results()}
  </>
}

function Directory({ query, setQuery, permit, setPermit, sort, setSort, snapshot, facilities, searchMessage, searching, restoreId, onRestored, select, nearby, startNearby, mapMessage, pointsLoading, retryPoints, status, area, leaveArea, skipToMap, discovery, comparison }: {
  comparison: ComparisonSelection
  discovery: ReactNode
  query: string; setQuery: (value: string) => void; permit: string; setPermit: (value: string) => void; sort: string; setSort: (value: string) => void
  snapshot: Snapshot | null; facilities: Facility[]; searchMessage: string; searching: boolean; restoreId: string | null; onRestored: () => void; select: (id: string) => void
  nearby: Nearby; startNearby: () => void; mapMessage: string; pointsLoading: boolean; retryPoints: () => void; status: ReturnType<typeof nearbyStatus>; area: boolean; leaveArea: () => void; skipToMap: () => void
}) {
  const local = nearby.active || area
  const choices = local ? nearby.permitChoices : snapshot?.permitChoices ?? []
  const permitChoices = permit && !choices.includes(permit) ? [...choices, permit] : choices
  const displayed = useMemo(() => {
    if (!sort) return nearby.facilities
    return [...nearby.facilities].sort((a, b) => {
      const x = a.lastInspectionScore, y = b.lastInspectionScore
      if (x == null) return y == null ? 0 : 1
      if (y == null) return -1
      return sort === 'score-asc' ? x - y : y - x
    })
  }, [nearby.facilities, sort])
  const nearButton = useRef<HTMLButtonElement>(null)
  const typeFilter = useRef<HTMLDivElement | null>(null)
  const typeFilterRef = useCallback((node: HTMLDivElement | null) => {
    if (!node && typeFilter.current?.contains(document.activeElement)) document.querySelector<HTMLInputElement>('#search')?.focus()
    typeFilter.current = node
  }, [])
  const focusNear = () => nearButton.current?.focus()
  const leave = () => { focusNear(); leaveArea() }
  const hasList = nearby.active || area ? nearby.facilities.length > 0 && !nearby.loading && !nearby.error && !nearby.lookupError : !searchMessage && (!searching || facilities.length > 0)
  useLayoutEffect(() => {
    if (restoreId && !hasList) {
      document.querySelector<HTMLInputElement>('#search')?.focus()
      onRestored()
    }
  }, [restoreId, hasList, onRestored])
  return <>
    <div className="directory-head">
      <div className="search-header">
        <h1>Find a place</h1>
        <p className="discovery-intro">Explore inspections and hear from visitors.</p>
        <div className="search-field">
          <Search size={18} aria-hidden />
          <input id="search" type="search" aria-label="Search by name, address, or ID" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search all Georgia" autoComplete="off" />
        </div>
        <div className="discovery-actions"><button ref={nearButton} className="primary near-button" onClick={nearby.locating ? nearby.exit : startNearby}><LocateFixed size={17} aria-hidden />{nearby.locating ? 'Cancel locating' : 'Near me'}</button>{(nearby.active || area) && <button onClick={leave}>All Georgia</button>}</div>
        {discovery}
      </div>
    </div>
    <div className="list-filters">
      {(permitChoices.length >= 2 || permit) && <div ref={typeFilterRef} className={permit ? 'filtered' : undefined}><label htmlFor="permit">Permit type</label><select id="permit" value={permit} onChange={e => setPermit(e.target.value)}><option value="">All types</option>{permitChoices.map(p => <option key={p} value={p}>{p}</option>)}</select></div>}
      <div><label htmlFor="sort">Sort</label><select id="sort" value={sort} onChange={e => setSort(e.target.value)}><option value="">{area ? 'Default' : nearby.active ? 'Nearest' : query.trim() ? 'Best match' : 'Name'}</option><option value="score-desc">Highest score</option><option value="score-asc">Lowest score</option></select></div>
    </div>
    <div className="results-heading"><span role={local ? undefined : 'status'}>{area ? 'Places in this map area' : nearby.active ? 'Nearby places' : searchMessage ? 'Search unavailable' : resultSummary(facilities.length, searching, sort)}</span></div>
    {hasList && (local || facilities.length > 0) && <button className="skip-link" onClick={skipToMap}>{comparison.ids.length >= 2 ? 'Skip to comparison' : 'Skip to map'}</button>}
    {area && sort && <p className="directory-notice">Score sorting reorders the shown places only.</p>}
    {(nearby.active || area) && snapshot && mapMessage && <p className="directory-notice">{mapMessage}</p>}
    {nearby.active || area ? <NearbyResults comparison={comparison} area={area} nearby={nearby} facilities={displayed} snapshot={snapshot} pointsLoading={pointsLoading} status={status} restoreId={restoreId} onRestored={onRestored} select={select} startNearby={startNearby} leave={leave} retryPoints={retryPoints} focusNear={focusNear} /> : searchMessage ? <p className="empty" role="alert">{searchMessage}</p> : searching && !facilities.length ? null : <FacilityList comparison={comparison} facilities={facilities} restoreId={restoreId} onRestored={onRestored} onSelect={select} />}
  </>
}

export default function App() {
  const [path, setPath] = useState(location.pathname)
  const [selected, setSelected] = useState<string | null>(selectedFromURL)
  const [panel, setPanel] = useState<'saved' | 'compare' | null>(() => comparisonFromURL().length >= 2 ? 'compare' : null)
  const saved = useSaved(() => openPanel('saved'))
  const [compareIDs, setCompareIDs] = useState<string[]>(() => {
    const shared = comparisonFromURL()
    return shared.length ? shared : saved.entries.filter(entry => entry.cmp).map(entry => entry.id)
  })
  const comparing = panel === 'compare' && compareIDs.length >= 2
  const [restoreId, setRestoreId] = useState<string | null>(null)
  const [detailState, setDetailState] = useState<{ id: string; detail: Detail | null; error: string } | null>(null)
  const [detailVersion, setDetailVersion] = useState(0)
  const loadDetail = useCallback(() => setDetailVersion(v => v + 1), [])
  useEffect(() => {
    if (!selected) return
    let active = true
    getDetail(selected).then(detail => { if (active) setDetailState({ id: selected, detail, error: '' }) }).catch(error => { if (active) setDetailState({ id: selected, detail: null, error: error.message }) })
    return () => { active = false }
  }, [selected, detailVersion])
  const currentDetail = detailState?.id === selected ? detailState : null
  const [query, setQuery] = useState('')
  const [permit, setPermit] = useState('')
  const [sort, setSort] = useState('')
  const [filters, setFilters] = useState<SearchFilters>({ name: '', address: '', minScore: '', maxScore: '', radius: '25' })
  const constrained = !!(query.trim() || permit || sort || filters.name || filters.address || filters.minScore || filters.maxScore)
  const { snapshot, mapMessage, pointsLoading, retryPoints } = useMapData()
  const [area, setArea] = useState<MapArea | null>(null)
  const [reset, setReset] = useState(0)
  const [movementVersion, setMovementVersion] = useState(0)
  const nearby = useNearby(snapshot, permit, area, filters, sort)
  const { facilities, searchMessage, searching } = useStatewideSearch(query, permit, sort, nearby.active || !!area, filters)
  const points = useMemo(() => {
    if (nearby.active && !nearby.origin) return (snapshot?.points || []).filter(p => !permit || p.permitType === permit)
    if (nearby.active && !area) return nearby.candidates.map(c => c.point)
    if (constrained && !area) return facilities.flatMap(f => f.coordinates ? [toPoint(f, f.coordinates)] : [])
    return (snapshot?.points || []).filter(p => !permit || p.permitType === permit)
  }, [snapshot, permit, constrained, area, facilities, nearby.active, nearby.origin, nearby.candidates])
  const fitPoints = useMemo(() => nearby.fitCandidates.map(c => c.point), [nearby.fitCandidates])
  const clearArea = () => { setArea(null); setMovementVersion(v => v + 1) }
  const leaveArea = () => { clearArea(); if (area || nearby.active) setReset(v => v + 1); nearby.exit() }
  const startNearby = () => { clearArea(); setRestoreId(null); setQuery(''); nearby.locate() }
  const updateQuery = (value: string) => { clearArea(); if (nearby.active) nearby.exit(); setQuery(value) }
  const onArea = useCallback((next: MapArea) => { if (!(query.trim() || sort || filters.name || filters.address || filters.minScore || filters.maxScore) && !nearby.locating && (!nearby.active || nearby.origin)) setArea(next) }, [query, sort, filters, nearby.locating, nearby.active, nearby.origin])
  const onRestored = useCallback(() => setRestoreId(null), [])
  const status = nearbyStatus(nearby, snapshot, pointsLoading, permit, area)
  const selectedPoint = useMemo(() => {
    const facility = currentDetail?.detail?.facility
    return facility?.coordinates ? toPoint(facility, facility.coordinates) : snapshot?.points.find(p => p.id === selected)
  }, [snapshot, selected, currentDetail])
  const [user, setUser] = useState<RecordModel | null>(pb.authStore.record)
  const [initialRecovery, setInitialRecovery] = useState(() => new URLSearchParams(location.search).get('resend') === 'verification')
  const [auth, setAuth] = useState(initialRecovery)
  const [LazyAuthPanel, setLazyAuthPanel] = useState(createAuthPanel)
  const [authAttempt, setAuthAttempt] = useState(0)
  const retryAuthImport = () => { setLazyAuthPanel(createAuthPanel()); setAuthAttempt(n => n + 1) }
  useEffect(() => {
    if (!initialRecovery) return
    const url = new URL(location.href)
    url.searchParams.delete('resend')
    history.replaceState(history.state, '', url)
  }, [initialRecovery])
  const [mobileMap, setMobileMap] = useState(() => !selectedFromURL() && (history.state?.pane ? history.state.pane !== 'list' : comparisonFromURL().length >= 2))
  useEffect(() => { history.replaceState({ ...history.state, pane: mobileMap ? comparing ? 'comparison' : 'map' : 'list' }, '', location.href) }, [mobileMap, comparing])
  const [isMobile, setIsMobile] = useState(() => matchMedia('(max-width: 720px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 720px)')
    const update = () => setIsMobile(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const mapSurface = !!selected || (isMobile && mobileMap)
  const showMapStatus = (nearby.active || !!area) && mapSurface && (nearby.locating || !!nearby.error || !snapshot || nearby.loading || !!nearby.lookupError || !nearby.candidates.length || !!nearby.missing || (nearby.origin?.accuracy ?? 0) > 1000)
  const [mapAttempt, setMapAttempt] = useState(0)
  const [LazyMapView, setLazyMapView] = useState(createMapView)
  const mapRef = useRef<HTMLDivElement>(null)
  const mapNearRef = useRef<HTMLButtonElement>(null)
  const accountRef = useRef<HTMLButtonElement>(null)
  const retryMapImport = () => { mapRef.current?.focus(); setLazyMapView(createMapView()); setMapAttempt(n => n + 1) }
  const skipToMap = () => { if (isMobile) flushSync(() => setMobileMap(true)); if (panel) document.getElementById(comparing ? 'comparison-title' : 'saved-title')?.focus(); else mapNearRef.current?.focus() }
  const closeAuth = () => { setAuth(false); requestAnimationFrame(() => accountRef.current?.focus()) }
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const stored = localStorage.getItem('theme')
    return stored === 'light' || stored === 'dark' ? stored : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  useEffect(() => {
    const unsubscribe = pb.authStore.onChange(() => setUser(pb.authStore.record))
    void refreshAuth()
    const onFocus = () => { if (pb.authStore.token) void refreshAuth() }
    window.addEventListener('focus', onFocus)
    return () => { unsubscribe(); window.removeEventListener('focus', onFocus) }
  }, [])
  useEffect(() => { if (!auth) setInitialRecovery(false) }, [auth])
  useShortcut('escape', closeAuth, {
    when: () => auth && !document.activeElement?.closest('.auth-panel[data-slot="dialog-content"]'),
    allowInInput: true,
  })
  useEffect(() => { document.documentElement.classList.toggle('dark', theme === 'dark'); document.documentElement.style.colorScheme = theme }, [theme])
  useEffect(() => {
    const handler = () => {
      if (nearby.locating) nearby.exit()
      setPath(location.pathname)
      const compared = comparisonFromURL()
      if (compared.length) setCompareIDs(compared)
      setPanel(compared.length >= 2 ? 'compare' : null)
      const next = selectedFromURL()
      const showMap = !next && (history.state?.pane === 'map' || history.state?.pane === 'comparison')
      setMobileMap(showMap)
      if (!next && !selected && !showMap) requestAnimationFrame(() => (document.getElementById('comparison-view-action') ?? document.getElementById('search'))?.focus())
      if (!next && selected) setRestoreId(selected)
      else if (next) setRestoreId(null)
      setSelected(next)
      if (next) setMobileMap(false)
    }
    addEventListener('popstate', handler)
    return () => removeEventListener('popstate', handler)
  }, [selected, nearby.locating, nearby.exit])

  function select(id: string | null) {
    if (nearby.locating) nearby.exit()
    setRestoreId(id ? null : selected)
    const url = new URL(location.href)
    url.pathname = id ? `/facilities/${encodeURIComponent(id)}` : '/'
    history.replaceState({ ...history.state, pane: mobileMap ? comparing ? 'comparison' : 'map' : 'list' }, '', location.href)
    history.pushState({ pane: 'list' }, '', url)
    setPath(location.pathname)
    setSelected(id)
    if (id) setMobileMap(false)
  }
  function openPanel(next: 'saved' | 'compare' | null, ids = compareIDs) {
    const url = new URL(location.href)
    if (next === 'compare') url.searchParams.set('compare', ids.join(',')); else url.searchParams.delete('compare')
    history.pushState({ pane: next ? 'comparison' : 'list' }, '', url)
    setPanel(next)
    setMobileMap(!!next)
  }
  function updateComparison(ids: string[]) {
    setCompareIDs(ids)
    for (const entry of saved.entries) if (entry.cmp !== ids.includes(entry.id)) saved.update(entry.id, { cmp: ids.includes(entry.id) })
    if (panel === 'compare') openPanel(ids.length >= 2 ? 'compare' : 'saved', ids)
  }
  const comparison: ComparisonSelection = {
    ids: compareIDs,
    toggle: id => {
      if (compareIDs.includes(id)) updateComparison(compareIDs.filter(item => item !== id))
      else if (compareIDs.length < COMPARE_LIMIT) updateComparison([...compareIDs, id])
    },
    clear: () => updateComparison([]),
  }
  function applyIntent(intent: SearchIntent) {
    clearArea(); setQuery(''); setPermit(intent.permit); setSort(intent.sort)
    setFilters({ name: intent.name, address: intent.address, minScore: intent.minScore == null ? '' : String(intent.minScore), maxScore: intent.maxScore == null ? '' : String(intent.maxScore), radius: String(intent.radius || 25) })
    if (intent.nearby) { if (!nearby.origin) nearby.locate() } else nearby.exit()
  }
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    localStorage.setItem('theme', next)
  }
  const accountRoute = path.match(/^\/(verify|reset-password)\/([^/]+)\/?$/)
  if (accountRoute) return <AccountLink key={path} kind={accountRoute[1] as 'verify' | 'reset-password'} token={accountRoute[2]} />

  return <AIUsageProvider userId={user?.collectionName === 'users' ? user.id : ''} onSignIn={() => setAuth(true)}>
    <div className="sr-only" role="status" aria-atomic="true">{(nearby.active || area) && !status.error ? status.text : ''}</div>
    <div className="sr-only" role="alert" aria-atomic="true">{(nearby.active || area) && status.error ? status.text : ''}</div>
    <Header theme={theme} toggleTheme={toggleTheme} user={user} auth={auth} setAuth={setAuth} home={() => select(null)} accountRef={accountRef} saved={saved} openSaved={() => openPanel('saved')} />
    {auth && <AuthImportBoundary key={authAttempt} onClose={closeAuth} onRetry={retryAuthImport}><Suspense fallback={<AuthImportFallback onClose={closeAuth} />}><LazyAuthPanel initialRecovery={initialRecovery} onClose={closeAuth} onSignedIn={closeAuth} /></Suspense></AuthImportBoundary>}
    <main className="workspace">
      <aside className={`sidebar ${mobileMap ? 'mobile-hidden' : ''}`}>
        {selected ? <FacilityDetail key={selected} id={selected} saved={saved} comparison={comparison} onHelp={() => {}} mapped={snapshot ? !!selectedPoint : undefined} coordinates={snapshot ? selectedPoint?.coordinates ?? null : undefined} origin={nearby.origin} retryMap={!snapshot && !pointsLoading ? retryPoints : null} onClose={() => select(null)} user={user} detail={currentDetail?.detail ?? null} error={currentDetail?.error ?? ''} missing={false} reload={loadDetail} onSignIn={() => setAuth(true)} /> :
          <Directory comparison={comparison} discovery={<><DiscoveryFilters filters={filters} onFilters={next => { clearArea(); setFilters(next) }} onIntent={applyIntent} nearby={nearby.active} cancelKey={JSON.stringify([query, permit, sort, filters, selected, nearby.active, nearby.origin?.sequence])} />{constrained && !area && <p className="muted">The map shows mapped places from these results; unmapped matches stay in the list.</p>}</>} area={!!area} leaveArea={leaveArea} query={query} setQuery={updateQuery} permit={permit} setPermit={setPermit} sort={sort} setSort={value => { clearArea(); setSort(value) }} snapshot={snapshot} facilities={facilities} searchMessage={searchMessage} searching={searching} restoreId={restoreId} onRestored={onRestored} select={select} nearby={nearby} startNearby={startNearby} mapMessage={mapMessage} pointsLoading={pointsLoading} retryPoints={retryPoints} status={status} skipToMap={skipToMap} />}
      </aside>
      <div ref={mapRef} tabIndex={-1} className={`map-panel ${mobileMap ? '' : 'mobile-hidden'}`}>
        {panel ? comparing
          ? <FacilityCompare saved={saved} comparison={comparison} onOpen={select} onBack={() => openPanel('saved')} onClose={() => openPanel(null)} />
          : <SavedPlaces saved={saved} comparison={comparison} onOpen={select} onCompare={() => openPanel('compare')} onClose={() => openPanel(null)} />
        : <>
        {mapMessage && (!nearby.active || (!!snapshot && mapSurface)) && <div className="map-notices"><p className="map-message" role="status">{mapMessage}</p></div>}
        {showMapStatus && <div className="map-message nearby-map-status">
          <NearbyStatus status={status} />
          {!nearby.locating && !nearby.error && !snapshot && !pointsLoading && <button onClick={() => { mapNearRef.current?.focus(); retryPoints() }}>Retry map data</button>}
          {nearby.lookupError && <button onClick={() => { mapNearRef.current?.focus(); nearby.retry() }}>Try again</button>}
          <button onClick={() => { mapNearRef.current?.focus(); leaveArea() }}>All Georgia</button>
        </div>}
        <button ref={mapNearRef} className="map-near" onClick={nearby.locating ? nearby.exit : startNearby}><LocateFixed size={17} aria-hidden /> {nearby.locating ? 'Cancel locating' : 'Near me'}</button>
        <MapImportBoundary key={mapAttempt} onRetry={retryMapImport}><Suspense fallback={<div className="map-failure">Loading map…</div>}><LazyMapView filtered={!area && (nearby.active ? !!nearby.origin : constrained)} selectedPoint={selectedPoint} statewidePoints={points} fitPoints={fitPoints} ready={!!snapshot} origin={nearby.origin} nearby={nearby.active} selected={selected} onSelect={select} theme={theme} detail={currentDetail?.detail?.facility ?? null} detailError={!!currentDetail?.error} area={!!area} reset={reset} onArea={onArea} cancelKey={`${movementVersion}-${permit}-${mobileMap}-${selected}-${JSON.stringify(filters)}-${sort}`} /></Suspense></MapImportBoundary>
        </>}
      </div>
      <ToggleGroup className="mobile-switch" aria-label="View" value={[mobileMap ? 'map' : 'list']} onValueChange={value => setMobileMap(value[0] === 'map')} deselectable={false}><Toggle value="list">List</Toggle><Toggle value="map">{comparing ? 'Compare' : 'Map'}</Toggle></ToggleGroup>
    </main>
    <ToastRegion>{() => <Toast><ToastTitle /><ToastAction /><ToastClose aria-label="Dismiss">×</ToastClose></Toast>}</ToastRegion>
  </AIUsageProvider>
}
