import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { RecordModel } from 'pocketbase'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { Toast, ToastAction, ToastClose, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { X } from 'lucide-react'
import { pb, refreshAuth } from './api'
import { AccountLink } from './AccountLink'
import { AIUsageProvider } from './AIUsage'
import { AuthDialog } from './AuthDialog'
import { withoutFilters } from './DiscoveryFilters'
import { FacilityCompare } from './FacilityCompare'
import { FacilityDetail } from './FacilityDetail'
import { distanceMiles } from './geolocation'
import { GradeHelp } from './GradeHelp'
import { MapPanel } from './MapPanel'
import type { MapFit } from './MapView'
import { MoreFilters } from './MoreFilters'
import { readPreference, useTheme, writePreference } from './preferences'
import { ResultsPanel } from './ResultsPanel'
import { SavedPlaces } from './SavedPlaces'
import { SearchBox, type AreaKind } from './SearchBox'
import { TopBar } from './TopBar'
import { useBrowse } from './useBrowse'
import { useDetail } from './useDetail'
import { useFocusReturn } from './useFocusReturn'
import { useNearby } from './useNearby'
import { useSaved } from './useSaved'
import { useWorkspace } from './useWorkspace'
import { useSheetHeights, WorkspaceSheet, type Snap } from './WorkspaceSheet'
import type { BrowseFilters, BrowseScope, Facility, MapArea, Point, SearchIntent, Summary } from './types'

const PHONE = '(max-width: 760px)'
const DEFAULT_RADIUS = 25

function usePhone() {
  return useSyncExternalStore(change => {
    const media = matchMedia(PHONE)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, () => matchMedia(PHONE).matches)
}

function useUser() {
  const [user, setUser] = useState<RecordModel | null>(pb.authStore.record)
  useEffect(() => {
    const unsubscribe = pb.authStore.onChange(() => setUser(pb.authStore.record))
    void refreshAuth()
    const onFocus = () => { if (pb.authStore.token) void refreshAuth() }
    window.addEventListener('focus', onFocus)
    return () => { unsubscribe(); window.removeEventListener('focus', onFocus) }
  }, [])
  return user
}

function useSignInPanel() {
  const [initialRecovery, setInitialRecovery] = useState(() => new URLSearchParams(location.search).get('resend') === 'verification')
  const [open, setOpen] = useState(initialRecovery)
  useEffect(() => {
    if (!initialRecovery) return
    const url = new URL(location.href)
    url.searchParams.delete('resend')
    history.replaceState(history.state, '', url)
  }, [])
  return {
    open,
    initialRecovery,
    show: () => setOpen(true),
    close: () => {
      setOpen(false)
      setInitialRecovery(false)
      requestAnimationFrame(() => document.getElementById('account')?.focus())
    },
  }
}

function useRadius() {
  const [radius, setRadius] = useState(() => {
    const stored = Number(readPreference('gai.radius'))
    return stored >= 1 && stored <= 100 ? stored : DEFAULT_RADIUS
  })
  return [radius, (next: number) => {
    const bounded = Math.min(100, Math.max(1, next))
    setRadius(bounded)
    writePreference('gai.radius', String(bounded))
  }] as const
}

function toPoint(facility: Facility): Point | null {
  const { id, permitType, coordinates, lastInspectionGrade, lastInspectionScore, scoreStatus } = facility
  return coordinates ? { id, permitType, coordinates, lastInspectionGrade, lastInspectionScore, scoreStatus } : null
}

/** The facts a list row and an open place both show. */
function recordOf({ latestInspectionId, lastInspectionDate, lastInspectionScore, lastInspectionGrade, scoreStatus }: Summary) {
  return JSON.stringify([latestInspectionId, lastInspectionDate, lastInspectionScore, lastInspectionGrade, scoreStatus])
}

function mapFit(filters: BrowseFilters, area: MapArea | null, origin: ReturnType<typeof useNearby>['origin'], browse: ReturnType<typeof useBrowse>): MapFit | null {
  if (area) return { key: 'area' }
  if (!browse.current) return null
  if (origin) {
    const listed = browse.current.facilities.flatMap(facility => facility.coordinates ? [facility.coordinates] : [])
    return { key: `nearby:${origin.sequence}`, coordinates: [origin.coordinates, ...listed] }
  }
  const { q, city, county } = filters
  if (!q && !city && !county) return { key: 'state', coordinates: null }
  return browse.points?.length ? { key: `results:${JSON.stringify([q, city, county])}`, coordinates: browse.points.map(point => point.coordinates) } : null
}

function Workspace() {
  const [theme, toggleTheme] = useTheme()
  const user = useUser()
  const signIn = useSignInPanel()
  const [helpOpen, setHelpOpen] = useState(false)
  const openSavedRef = useRef(() => {})
  const store = useSaved(() => openSavedRef.current())
  const workspace = useWorkspace(store)
  const saved = { ...store, save: workspace.savePlace }
  const { filters, selected, panel, top, comparison, setFilters, showPanel } = workspace
  const nearby = useNearby()
  const [radius, setRadius] = useRadius()
  const [area, setArea] = useState<MapArea | null>(null)
  const [movement, setMovement] = useState(0)
  const scope = useMemo<BrowseScope>(() => area ? { kind: 'area', bounds: area.bounds }
    : nearby.origin ? { kind: 'nearby', coordinates: nearby.origin.coordinates, radius } : { kind: 'state' }, [area, nearby.origin, radius])
  const browse = useBrowse(filters, scope)
  const detail = useDetail(selected)
  const [hovered, setHovered] = useState<string | null>(null)

  const phone = usePhone()
  const [topBar, setTopBar] = useState<HTMLElement | null>(null)
  const heights = useSheetHeights(topBar)
  const [snap, setSnap] = useState<Snap>(() => panel ? 'full' : 'mid')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const rememberOpener = useFocusReturn(selected, panel)

  const listed = browse.current?.facilities ?? browse.latest?.facilities
  const facilities = useMemo<Summary[]>(() => (listed ?? []).map(facility => area && nearby.origin && facility.coordinates
    ? { ...facility, distanceMiles: distanceMiles(nearby.origin.coordinates, facility.coordinates) }
    : facility), [listed, area, nearby.origin])

  const selectedPoint = useMemo(() => {
    if (!selected) return null
    const loaded = detail.detail?.facility
    return (loaded && toPoint(loaded)) ?? browse.snapshot?.points.find(point => point.id === selected) ?? null
  }, [selected, detail.detail, browse.snapshot])

  const row = facilities.find(facility => facility.id === selected)
  const openRecord = detail.detail && recordOf(detail.detail.facility)
  const recordsDiffer = !!row && !!openRecord && recordOf(row) !== openRecord
  // Asks the directory once per record; the list then offers a manual refresh of both.
  useEffect(() => {
    if (recordsDiffer) browse.revalidate()
  }, [recordsDiffer, openRecord])

  const directoryVersion = browse.latest?.version
  const detailCheckedFor = useRef(directoryVersion)
  useEffect(() => {
    if (detailCheckedFor.current && detailCheckedFor.current !== directoryVersion) detail.reload()
    detailCheckedFor.current = directoryVersion
  }, [directoryVersion])

  function refreshRecords() {
    browse.revalidate()
    detail.reload()
  }

  useEffect(() => {
    if (selected) document.querySelector(`[data-result="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  function leaveScope() {
    setArea(null)
    setMovement(value => value + 1)
    nearby.exit()
  }

  function locate() {
    setArea(null)
    nearby.locate()
    if (phone) showPanel('list')
  }

  function onArea(next: MapArea) {
    if (!nearby.locating) setArea(next)
  }

  function select(id: string) {
    if (nearby.locating) nearby.exit()
    rememberOpener(id)
    workspace.openPlace(id)
    if (phone && snap === 'low') setSnap('mid')
  }

  function openSaved() {
    workspace.openPanel('saved')
    setSnap('full')
  }
  openSavedRef.current = openSaved

  function openCompare() {
    workspace.openPanel('compare')
    setSnap('full')
  }

  function closeTray() {
    workspace.openPanel(null)
    setSnap('mid')
  }

  const toggleSaved = () => panel && (!phone || top === 'tray') ? closeTray() : openSaved()

  function search(query: string) {
    if (query) leaveScope()
    setFilters({ ...filters, q: query || undefined })
    if (phone && top !== 'list') showPanel('list')
  }

  function pickArea(kind: AreaKind, name: string) {
    setFilters({ ...filters, q: undefined, [kind]: name })
    if (phone) showPanel('list')
  }

  function submitSearch() {
    const results = browse.current
    if (filters.q && results?.total === 1) select(results.facilities[0].id)
    else if (phone) (document.activeElement as HTMLElement).blur()
  }

  function showAll() {
    leaveScope()
    setFilters(withoutFilters({ sort: filters.sort }))
    document.getElementById('search')?.focus()
  }

  function applyIntent(intent: SearchIntent) {
    setArea(null)
    setFilters({
      name: intent.name || undefined,
      address: intent.address || undefined,
      permit: intent.permit || undefined,
      minScore: intent.minScore ?? undefined,
      maxScore: intent.maxScore ?? undefined,
      sort: intent.sort || undefined,
    })
    setRadius(intent.radius || DEFAULT_RADIUS)
    if (!intent.nearby) nearby.exit()
    else if (!nearby.origin) nearby.locate()
  }

  function dismissTop() {
    if (signIn.open) signIn.close()
    else if (panel && (top === 'tray' || !selected || document.activeElement?.closest('.tray-panel'))) {
      if (panel === 'compare') workspace.openPanel('saved')
      else closeTray()
    } else if (selected) workspace.closePlace()
  }
  useShortcut('escape', dismissTop, { allowInInput: true, when: () => !helpOpen && !document.activeElement?.closest('[data-slot="dialog-content"], [role="listbox"], [role="alertdialog"], [aria-expanded="true"][role="combobox"]') })

  const nearbyStatus = nearby.locating
    ? <p className="scope-note" role="status">Finding your location… <button type="button" className="link-button" onClick={nearby.exit}>Cancel</button></p>
    : nearby.error
      ? <div className="scope-note" role="alert">{nearby.error} <button type="button" className="link-button" onClick={locate}>Try again</button> <button type="button" className="link-button" onClick={leaveScope}>Browse all Georgia</button></div>
      : nearby.origin && nearby.origin.accuracy > 1000
        ? <p className="scope-note" role="status">Your location is approximate; results may be less precise.</p>
        : null

  const mapNotices = <>
    {browse.pointsError && <p role="alert">{browse.pointsError} <button type="button" className="link-button" onClick={browse.revalidate}>Retry map data</button></p>}
    {browse.pointsUpdating && <p role="status">Updating the map to match the list…</p>}
    {browse.snapshot?.stale && <p role="status">Showing map records{browse.snapshot.generatedAt && ` from ${new Date(browse.snapshot.generatedAt).toLocaleString()}`}. Newer ones may be available.</p>}
    {nearby.locating && <p>Finding your location…</p>}
    {nearby.error && <p>{nearby.error}</p>}
  </>
  const hasNotices = !!(browse.pointsError || browse.pointsUpdating || browse.snapshot?.stale || nearby.locating || nearby.error)

  return <AIUsageProvider userId={user?.collectionName === 'users' ? user.id : ''} onSignIn={signIn.show}>
    <nav className="skip-links" aria-label="Skip to">
      <a href="#results" onClick={() => showPanel('list')}>Skip to results</a>
      <a href="#map">Skip to map</a>
      {panel === 'compare' && <a href="#tray">Skip to comparison</a>}
    </nav>
    <main className="app" data-detail={selected ? '' : undefined} style={{ ['--attribution-offset' as string]: `${phone ? Math.min(heights[snap], heights.mid) : 0}px` }}>
      <header className="top" ref={setTopBar}>
        <TopBar savedCount={saved.entries.length} savedOpen={!!panel} theme={theme} user={user} authOpen={signIn.open}
          onHome={() => { if (selected) workspace.closePlace() }} onSaved={toggleSaved} onHelp={() => setHelpOpen(true)} onTheme={toggleTheme}
          onAccount={signIn.open ? signIn.close : signIn.show} />
        <SearchBox value={filters.q ?? ''} suggestions={browse.current?.suggestions ?? null} onChange={search} onPickPlace={select} onPickArea={pickArea} onSubmit={submitSearch} />
      </header>
      <MapPanel locating={nearby.locating} onLocate={locate} onCancelLocate={nearby.exit} notices={hasNotices ? mapNotices : null}
        points={browse.points ?? []} selected={selectedPoint} hovered={hovered} origin={nearby.origin} fit={mapFit(filters, area, nearby.origin, browse)}
        bottomInset={phone ? Math.min(heights[snap], heights.mid) : 0} theme={theme} cancelKey={`${movement}`}
        onSelect={select} onHover={setHovered} onArea={onArea} onShowAll={leaveScope} />
      <WorkspaceSheet phone={phone} top={top} snap={snap} heights={heights} onSnap={setSnap} onEscape={dismissTop}>
        <ResultsPanel browse={browse} recordsDiffer={recordsDiffer} onRefreshRecords={refreshRecords} scope={scope} filters={filters} facilities={facilities} selected={selected} hovered={hovered} saved={saved} comparison={comparison}
          nearbyStatus={nearbyStatus} offerCompare={workspace.compareChanged || !!selected && comparison.ids.includes(selected)} filtersOpen={filtersOpen}
          more={<MoreFilters filters={filters} permits={browse.latest?.facets.permits ?? []} radius={radius} nearby={!!nearby.origin}
            onApply={(next, miles) => { setRadius(miles); setFilters(next) }} onIntent={applyIntent}
            cancelKey={JSON.stringify([filters, selected, area, nearby.origin?.sequence])} />}
          onFiltersOpen={() => { setFiltersOpen(open => !open); if (snap === 'low') setSnap('mid') }}
          onChange={setFilters} onCounty={county => setFilters({ ...filters, county })} onQuery={search} onShowAll={showAll} onLeaveScope={leaveScope}
          onSelect={select} onHover={setHovered} onCompare={openCompare} />
        {selected && <aside className="detail-panel" aria-label="Place detail" key={selected}>
          <FacilityDetail id={selected} detail={detail.detail} error={detail.error} missing={detail.missing} reload={detail.reload}
            onClose={workspace.closePlace} user={user} onSignIn={signIn.show}
            mapped={browse.snapshot ? !!selectedPoint : undefined} coordinates={browse.snapshot ? selectedPoint?.coordinates ?? null : undefined}
            origin={nearby.origin} retryMap={!browse.snapshot && browse.pointsError ? browse.revalidate : null}
            saved={saved} comparison={comparison} onHelp={() => setHelpOpen(true)} />
        </aside>}
        {panel && <section className="tray-panel" id="tray" tabIndex={-1} data-panel={panel} aria-label={panel === 'compare' ? 'Comparison' : 'Saved places'}>
          {panel === 'compare' && comparison.ids.length >= 2
            ? <FacilityCompare saved={saved} comparison={comparison} onOpen={select} onBack={() => workspace.openPanel('saved')} onClose={closeTray} />
            : <SavedPlaces saved={saved} comparison={comparison} onOpen={select} onCompare={openCompare} onClose={closeTray} />}
        </section>}
      </WorkspaceSheet>
    </main>
    {signIn.open && <AuthDialog initialRecovery={signIn.initialRecovery} onClose={signIn.close} />}
    <GradeHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    <ToastRegion>{() => <Toast><ToastTitle /><ToastAction /><ToastClose className="icon-action" aria-label="Dismiss"><X size={16} aria-hidden /></ToastClose></Toast>}</ToastRegion>
  </AIUsageProvider>
}

export default function App() {
  const account = location.pathname.match(/^\/(verify|reset-password)\/([^/]+)\/?$/)
  if (account) return <AccountLink kind={account[1] as 'verify' | 'reset-password'} token={account[2]} />
  return <Workspace />
}
