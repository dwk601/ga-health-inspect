import { Component, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ErrorEvent as MapErrorEvent } from 'maplibre-gl'
import { Maximize, Minus, Plus } from 'lucide-react'
import { Map, MapMarker, MarkerContent, useMap } from '@/components/ui/map'
import { MapFailure } from './MapFailure'
import { PlaceLayers } from './PlaceLayers'
import type { Origin } from './useNearby'
import type { Coordinates, MapArea, Point } from './types'

/** A new key moves the map once: null coordinates show the whole state, absent ones keep the view. */
export type MapFit = { key: string; coordinates?: Coordinates[] | null }

const georgiaBounds: [Coordinates, Coordinates] = [[-85.61, 30.36], [-80.84, 35.0]]
const MOVE_DEBOUNCE_MS = 300
const LOAD_TIMEOUT_MS = 15000
const FIT_PADDING = 40

function duration() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500
}

function padding(bottomInset: number, space = FIT_PADDING) {
  return { top: space, right: space, left: space, bottom: space + bottomInset }
}

function boundsOf(coordinates: Coordinates[]): [Coordinates, Coordinates] {
  let [west, south] = coordinates[0]
  let [east, north] = coordinates[0]
  for (const [longitude, latitude] of coordinates) {
    west = Math.min(west, longitude); east = Math.max(east, longitude)
    south = Math.min(south, latitude); north = Math.max(north, latitude)
  }
  return [[west, south], [east, north]]
}

class MapErrorBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <MapFailure onRetry={this.props.onRetry} /> : this.props.children }
}

function MapLoadMonitor({ onLoaded, onFailure }: { onLoaded: () => void; onFailure: () => void }) {
  const { map } = useMap()
  useEffect(() => {
    if (!map) return
    const onStyleLoad = () => onLoaded()
    const onError = (event: MapErrorEvent) => { if (/worker/i.test(event.error.message)) onFailure() }
    map.on('style.load', onStyleLoad)
    map.on('error', onError)
    if (map.getStyle()?.layers) onLoaded()
    map.getCanvas().addEventListener('webglcontextlost', onFailure)
    map.getCanvas().setAttribute('aria-label', 'Map. Arrow keys pan, plus and minus zoom, zero shows the whole state. Every place on the map is also in the results list.')
    return () => { map.off('style.load', onStyleLoad); map.off('error', onError); map.getCanvas().removeEventListener('webglcontextlost', onFailure) }
  }, [map, onLoaded, onFailure])
  return null
}

function useVisibleSize(onResize: () => void) {
  const { map } = useMap()
  const latest = useRef(onResize)
  latest.current = onResize
  useEffect(() => {
    if (!map) return
    const observer = new ResizeObserver(() => {
      if (!map.getContainer().clientWidth || !map.getContainer().clientHeight) return
      map.resize()
      latest.current()
    })
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])
}

function FitView({ fit, bottomInset, selected }: { fit: MapFit | null; bottomInset: number; selected: Point | null }) {
  const { map, isLoaded } = useMap()
  const fitted = useRef('')
  const moved = useRef('')
  const wholeState = useRef(true)
  const apply = () => {
    if (!map || !isLoaded || !fit || fitted.current === fit.key || !map.getContainer().clientHeight) return
    const first = !fitted.current
    fitted.current = fit.key
    wholeState.current = fit.coordinates === null
    if (fit.coordinates === undefined) return
    // A place opened from a link stays in view while the first results arrive.
    if (first && selected) return
    const bounds = fit.coordinates?.length ? boundsOf(fit.coordinates) : georgiaBounds
    map.fitBounds(bounds, { padding: padding(bottomInset, fit.coordinates ? FIT_PADDING + 20 : 20), maxZoom: 13, duration: first ? 0 : duration() })
  }
  useEffect(apply, [map, isLoaded, fit])
  useVisibleSize(() => {
    apply()
    if (map && wholeState.current && !selected) map.fitBounds(georgiaBounds, { padding: padding(bottomInset, 20), duration: 0 })
  })
  const longitude = selected?.coordinates[0]
  const latitude = selected?.coordinates[1]
  useEffect(() => {
    if (!selected) { moved.current = ''; return }
    if (!map || !isLoaded || moved.current === selected.id || longitude === undefined || latitude === undefined) return
    moved.current = selected.id
    wholeState.current = false
    map.easeTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), 12), offset: [0, -bottomInset / 2], duration: duration() })
  }, [map, isLoaded, selected?.id, longitude, latitude])
  return null
}

/** Reports the view only after the visitor moves it, never after a programmatic fit or resize. */
function AreaMovement({ onArea, bottomInset, cancelKey }: { onArea: (area: MapArea) => void; bottomInset: number; cancelKey: string }) {
  const { map } = useMap()
  const latest = useRef({ onArea, bottomInset })
  latest.current = { onArea, bottomInset }
  useEffect(() => {
    if (!map) return
    let timer: number | undefined
    const cancel = () => { clearTimeout(timer); timer = undefined }
    const onMoveEnd = (event: { originalEvent?: unknown; user?: boolean }) => {
      cancel()
      if (!event.originalEvent && !event.user) return
      timer = window.setTimeout(() => {
        const { clientWidth, clientHeight } = map.getContainer()
        const visible = clientHeight - latest.current.bottomInset
        if (!clientWidth || visible <= 0) return
        const southWest = map.unproject([0, visible]); const northEast = map.unproject([clientWidth, 0])
        const center = map.unproject([clientWidth / 2, visible / 2])
        latest.current.onArea({ bounds: [[southWest.lng, southWest.lat], [northEast.lng, northEast.lat]], center: [center.lng, center.lat] })
      }, MOVE_DEBOUNCE_MS)
    }
    map.on('movestart', cancel); map.on('moveend', onMoveEnd)
    return () => { cancel(); map.off('movestart', cancel); map.off('moveend', onMoveEnd) }
  }, [map, cancelKey])
  return null
}

function ZoomControls({ bottomInset, onShowAll }: { bottomInset: number; onShowAll: () => void }) {
  const { map } = useMap()
  const fitState = () => {
    map?.fitBounds(georgiaBounds, { padding: padding(bottomInset, 20), duration: duration() })
    onShowAll()
  }
  useEffect(() => {
    if (!map) return
    const canvas = map.getCanvas()
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === '0') fitState() }
    canvas.addEventListener('keydown', onKey)
    return () => canvas.removeEventListener('keydown', onKey)
  })
  return <div className="zoom" role="group" aria-label="Map zoom">
    <button type="button" className="icon-action" aria-label="Zoom in" onClick={() => map?.zoomIn({ duration: duration() }, { user: true })}><Plus size={20} aria-hidden /></button>
    <button type="button" className="icon-action" aria-label="Zoom out" onClick={() => map?.zoomOut({ duration: duration() }, { user: true })}><Minus size={20} aria-hidden /></button>
    <button type="button" className="icon-action" aria-label="Show whole state" title="Show whole state" onClick={fitState}><Maximize size={20} aria-hidden /></button>
  </div>
}

const key = import.meta.env.VITE_CARTO_KEY as string | undefined
function transformRequest(url: string) {
  if (key) {
    const parsed = new URL(url, window.location.href)
    if (parsed.hostname === 'basemaps.cartocdn.com' || parsed.hostname.endsWith('.basemaps.cartocdn.com')) {
      parsed.searchParams.set('api_key', key)
      return { url: parsed.toString() }
    }
  }
  return { url }
}

export function MapView({ points, selected, hovered, origin, fit, bottomInset, theme, cancelKey, onSelect, onHover, onArea, onShowAll }: {
  points: Point[]
  selected: Point | null
  hovered: string | null
  origin: Origin | null
  fit: MapFit | null
  bottomInset: number
  theme: 'light' | 'dark'
  cancelKey: string
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  onArea: (area: MapArea) => void
  onShowAll: () => void
}) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const region = useRef<HTMLDivElement>(null)
  const onLoaded = useCallback(() => setLoaded(true), [])
  const onFailure = useCallback(() => setFailed(true), [])
  const retry = () => { region.current?.focus(); setLoaded(false); setFailed(false); setAttempt(value => value + 1) }
  useEffect(() => {
    if (loaded) return
    const timer = window.setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [loaded, attempt])
  // Escape belongs to the panels, not the map.
  const keepEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') event.preventDefault() }
  return <div ref={region} className="map-area" tabIndex={-1} onKeyDown={keepEscape}>
    <MapErrorBoundary key={attempt} onRetry={retry}>{failed ? <MapFailure onRetry={retry} /> : <Map bounds={georgiaBounds} fitBoundsOptions={{ padding: 20 }} theme={theme} transformRequest={transformRequest} dragRotate={false} pitchWithRotate={false}>
      <MapLoadMonitor onLoaded={onLoaded} onFailure={onFailure} />
      <AreaMovement onArea={onArea} bottomInset={bottomInset} cancelKey={cancelKey} />
      <FitView fit={fit} bottomInset={bottomInset} selected={selected} />
      <PlaceLayers points={points} selected={selected} hovered={hovered} onSelect={onSelect} onHover={onHover} />
      {origin && <MapMarker longitude={origin.coordinates[0]} latitude={origin.coordinates[1]}><MarkerContent><span className="origin-marker" role="img" aria-label="Your location">You</span></MarkerContent></MapMarker>}
      <ZoomControls bottomInset={bottomInset} onShowAll={onShowAll} />
    </Map>}</MapErrorBoundary>
  </div>
}
