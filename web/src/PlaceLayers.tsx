import { useEffect, useRef } from 'react'
import { Popup, type GeoJSONSource, type Map as MapLibreMap, type MapGeoJSONFeature, type MapLayerMouseEvent } from 'maplibre-gl'
import { useMap } from '@/components/ui/map'
import { lookupFacilities } from './api'
import { gradeMarkPaths } from './GradeMark'
import { facilityTitle } from './facilityName'
import { describeGrade, describeScore } from './format'
import type { Grade, Point } from './types'

const PLACES = 'places'
const SELECTED = 'selected-place'
const HOVERED = 'hovered-place'
const CLUSTERS = 'place-clusters'
const MARKS = 'place-marks'
const CLUSTER_RADIUS = 44
const GRADES: Grade[] = ['A', 'B', 'C', 'U']
const PIXELS = 2
const BOX = 56 // room around a 40-unit mark for its halo and ring

function cssColor(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

type Mark = Grade | 'none' | 'not-scored'
const MARK_NAMES: Mark[] = [...GRADES, 'none', 'not-scored']

/** The list's mark, drawn with a halo so it reads over streets; a selected one gains a ring. */
function drawMark(mark: Mark, selected: boolean) {
  const size = selected ? 58 : 38
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size * PIXELS
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.scale(size * PIXELS / BOX, size * PIXELS / BOX)
  context.translate((BOX - 40) / 2, (BOX - 40) / 2)
  context.lineJoin = 'round'
  const graded = mark !== 'none' && mark !== 'not-scored'
  const shape = new Path2D(gradeMarkPaths[graded ? mark : 'A'])
  const halo = (color: string, width: number) => { context.strokeStyle = color; context.lineWidth = width; context.stroke(shape) }
  if (selected) halo(cssColor('--ink'), 13)
  halo(cssColor('--surface'), selected ? 7 : 6)
  context.fillStyle = cssColor(graded ? `--grade-${mark.toLowerCase()}` : '--surface')
  context.fill(shape)
  if (graded) {
    context.fillStyle = cssColor(`--on-grade-${mark.toLowerCase()}`)
    context.font = '750 22px "Public Sans", sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(mark, 20, 21.5)
  } else {
    context.setLineDash(mark === 'not-scored' ? [5, 3] : [])
    halo(cssColor('--control'), 2.5)
    context.setLineDash([])
    context.strokeStyle = cssColor('--ink-muted')
    context.lineWidth = 3
    context.stroke(new Path2D('M13 20H27'))
  }
  return context.getImageData(0, 0, canvas.width, canvas.height)
}

function addImages(map: MapLibreMap) {
  for (const mark of MARK_NAMES) {
    for (const selected of [false, true]) {
      const id = `mark-${mark}${selected ? '-selected' : ''}`
      const image = drawMark(mark, selected)
      if (!image) continue
      if (map.hasImage(id)) map.removeImage(id)
      map.addImage(id, image, { pixelRatio: PIXELS })
    }
  }
}

function markOf(point: Point): Mark {
  return point.lastInspectionGrade ?? (point.scoreStatus === 'not_scored' ? 'not-scored' : 'none')
}

function collection(points: Point[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: points.map(point => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: point.coordinates },
      properties: { id: point.id, mark: markOf(point), grade: point.lastInspectionGrade ?? '', score: point.lastInspectionScore, status: point.scoreStatus },
    })),
  }
}

function addLayers(map: MapLibreMap) {
  addImages(map)
  const tally = Object.fromEntries(GRADES.map(grade => [grade, ['+', ['case', ['==', ['get', 'grade'], grade], 1, 0]]]))
  map.addSource(PLACES, { type: 'geojson', data: collection([]), cluster: true, clusterRadius: CLUSTER_RADIUS, clusterMaxZoom: 14, clusterProperties: tally })
  map.addSource(SELECTED, { type: 'geojson', data: collection([]) })
  map.addSource(HOVERED, { type: 'geojson', data: collection([]) })
  map.addLayer({
    id: CLUSTERS, type: 'circle', source: PLACES, filter: ['has', 'point_count'],
    paint: { 'circle-color': cssColor('--surface'), 'circle-stroke-color': cssColor('--ink'), 'circle-stroke-width': 1.5, 'circle-radius': ['step', ['get', 'point_count'], 15, 10, 17, 100, 20, 1000, 24] },
  })
  map.addLayer({
    id: 'place-cluster-counts', type: 'symbol', source: PLACES, filter: ['has', 'point_count'],
    layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Open Sans Bold'], 'text-size': 13, 'text-allow-overlap': true },
    paint: { 'text-color': cssColor('--ink') },
  })
  map.addLayer({
    id: MARKS, type: 'symbol', source: PLACES, filter: ['!', ['has', 'point_count']],
    layout: { 'icon-image': ['concat', 'mark-', ['get', 'mark']], 'icon-allow-overlap': true },
  })
  map.addLayer({
    id: HOVERED, type: 'circle', source: HOVERED,
    paint: { 'circle-color': 'transparent', 'circle-stroke-color': cssColor('--ink'), 'circle-stroke-width': 2.5, 'circle-radius': ['get', 'radius'] },
  })
  map.addLayer({
    id: SELECTED, type: 'symbol', source: SELECTED,
    layout: { 'icon-image': ['concat', 'mark-', ['get', 'mark'], '-selected'], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
  })
}

function removeLayers(map: MapLibreMap) {
  if (!map.style) return
  for (const id of [SELECTED, HOVERED, MARKS, 'place-cluster-counts', CLUSTERS]) if (map.getLayer(id)) map.removeLayer(id)
  for (const id of [SELECTED, HOVERED, PLACES]) if (map.getSource(id)) map.removeSource(id)
}

function setData(map: MapLibreMap, id: string, data: GeoJSON.GeoJSON) {
  map.getSource<GeoJSONSource>(id)?.setData(data)
}

function coordinatesOf(feature: MapGeoJSONFeature) {
  return (feature.geometry as GeoJSON.Point).coordinates as [number, number]
}

function tooltip(title: string, detail: string) {
  const content = document.createElement('div')
  const heading = document.createElement('b')
  heading.textContent = title
  content.append(heading, detail)
  return content
}

function clusterSummary(properties: Record<string, unknown>) {
  const graded = GRADES.filter(grade => Number(properties[grade])).map(grade => `${Number(properties[grade]).toLocaleString()} × ${grade}`)
  return graded.join(', ') || 'No graded places'
}

/** Rings the place's mark, or the cluster that currently holds it. */
async function findRing(map: MapLibreMap, point: Point): Promise<{ coordinates: [number, number]; radius: number } | null> {
  const screen = map.project(point.coordinates)
  const reach = CLUSTER_RADIUS + 8
  const nearby = map.queryRenderedFeatures([[screen.x - reach, screen.y - reach], [screen.x + reach, screen.y + reach]], { layers: [MARKS, CLUSTERS] })
  if (nearby.some(feature => feature.properties.id === point.id)) return { coordinates: point.coordinates, radius: 19 }
  const source = map.getSource<GeoJSONSource>(PLACES)
  for (const cluster of nearby.filter(feature => feature.properties.cluster)) {
    const leaves = await source?.getClusterLeaves(cluster.properties.cluster_id, cluster.properties.point_count, 0)
    if (leaves?.some(leaf => leaf.properties?.id === point.id)) return { coordinates: coordinatesOf(cluster), radius: 27 }
  }
  return null
}

export function PlaceLayers({ points, selected, hovered, onSelect, onHover }: {
  points: Point[]
  selected: Point | null
  hovered: string | null
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  const { map, isLoaded } = useMap()
  const handlers = useRef({ onSelect, onHover })
  handlers.current = { onSelect, onHover }
  // Cluster ids last only as long as the data they came from.
  const expansion = useRef(0)

  useEffect(() => {
    if (!map || !isLoaded) return
    addLayers(map)
    const popup = new Popup({ closeButton: false, closeOnClick: false, className: 'map-tip', offset: 18, focusAfterOpen: false })
    let lookup: AbortController | null = null
    const hide = () => {
      lookup?.abort()
      popup.remove()
      map.getCanvas().style.cursor = ''
      handlers.current.onHover(null)
    }
    const show = (feature: MapGeoJSONFeature, content: HTMLElement) => popup.setLngLat(coordinatesOf(feature)).setDOMContent(content).addTo(map)
    const hoverMark = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0]
      if (!feature) return
      const { id, grade, score, status } = feature.properties
      const facts = `${describeGrade(grade || null)}, ${describeScore(score ?? null, status)}`
      lookup?.abort()
      const request = new AbortController()
      lookup = request
      map.getCanvas().style.cursor = 'pointer'
      handlers.current.onHover(id)
      show(feature, tooltip(facts, ''))
      lookupFacilities([id], request.signal).then(([facility]) => {
        if (facility && !request.signal.aborted) show(feature, tooltip(facilityTitle(facility), facts))
      }).catch(() => {})
    }
    const hoverCluster = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0]
      if (!feature) return
      map.getCanvas().style.cursor = 'pointer'
      show(feature, tooltip(`${Number(feature.properties.point_count).toLocaleString()} places`, clusterSummary(feature.properties)))
    }
    const openMark = (event: MapLayerMouseEvent) => {
      const id = event.features?.[0]?.properties.id
      if (id) { hide(); handlers.current.onSelect(id) }
    }
    const openCluster = async (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0]
      const source = map.getSource<GeoJSONSource>(PLACES)
      if (!feature || !source) return
      hide()
      const current = ++expansion.current
      const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id).catch(() => null)
      if (zoom === null || expansion.current !== current) return
      // Marked as the visitor's own movement, so the list follows the zoom.
      map.easeTo({ center: coordinatesOf(feature), zoom, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500 }, { user: true })
    }
    const marks = [MARKS, SELECTED]
    map.on('mouseenter', marks, hoverMark)
    map.on('mouseenter', CLUSTERS, hoverCluster)
    map.on('mouseleave', marks, hide)
    map.on('mouseleave', CLUSTERS, hide)
    map.on('click', marks, openMark)
    map.on('click', CLUSTERS, openCluster)
    return () => {
      expansion.current++
      hide()
      map.off('mouseenter', marks, hoverMark)
      map.off('mouseenter', CLUSTERS, hoverCluster)
      map.off('mouseleave', marks, hide)
      map.off('mouseleave', CLUSTERS, hide)
      map.off('click', marks, openMark)
      map.off('click', CLUSTERS, openCluster)
      removeLayers(map)
    }
  }, [map, isLoaded])

  // The selection has its own source, so it stays visible when filtered out and is never counted twice.
  useEffect(() => {
    if (!map || !isLoaded) return
    expansion.current++
    setData(map, PLACES, collection(selected ? points.filter(point => point.id !== selected.id) : points))
  }, [map, isLoaded, points, selected?.id])
  useEffect(() => {
    if (map && isLoaded) setData(map, SELECTED, collection(selected ? [selected] : []))
  }, [map, isLoaded, selected])

  useEffect(() => {
    if (!map || !isLoaded) return
    let active = true
    const point = hovered && hovered !== selected?.id ? points.find(item => item.id === hovered) : undefined
    const draw = async () => {
      const ring = point ? await findRing(map, point).catch(() => null) : null
      if (!active) return
      setData(map, HOVERED, { type: 'FeatureCollection', features: ring ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: ring.coordinates }, properties: { radius: ring.radius } }] : [] })
    }
    void draw()
    map.on('moveend', draw)
    return () => { active = false; map.off('moveend', draw) }
  }, [map, isLoaded, hovered, points, selected?.id])

  return null
}
