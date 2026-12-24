import { Component, Suspense, lazy, useState, type ComponentProps, type ReactNode } from 'react'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { LocateFixed } from 'lucide-react'
import { MapFailure } from './MapFailure'
import type { MapView } from './MapView'

const createMapView = () => lazy(async () => {
  const { setWorkerUrl } = await import('maplibre-gl')
  setWorkerUrl(workerUrl)
  const { MapView } = await import('./MapView')
  return { default: MapView }
})

class ImportBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <MapFailure onRetry={this.props.onRetry} /> : this.props.children }
}

export function MapPanel({ locating, onLocate, onCancelLocate, notices, ...map }: ComponentProps<typeof MapView> & {
  locating: boolean
  onLocate: () => void
  onCancelLocate: () => void
  notices: ReactNode
}) {
  const [loader, setLoader] = useState(() => ({ Component: createMapView(), attempt: 0 }))
  const retry = () => setLoader(({ attempt }) => ({ Component: createMapView(), attempt: attempt + 1 }))
  return <section className="map" id="map" aria-label="Map of Georgia" tabIndex={-1}>
    <button type="button" className="button near-me" onClick={locating ? onCancelLocate : onLocate}>
      <LocateFixed size={18} aria-hidden />{locating ? 'Cancel locating' : 'Near me'}
    </button>
    {notices && <div className="map-notices">{notices}</div>}
    <ImportBoundary key={loader.attempt} onRetry={retry}>
      <Suspense fallback={<div className="map-failure">Loading map…</div>}><loader.Component {...map} /></Suspense>
    </ImportBoundary>
  </section>
}
