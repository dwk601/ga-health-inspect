import { useCallback, useEffect, useState } from 'react'
import { COMPARE_LIMIT, type SavedStore } from './useSaved'
import { filtersFromSearch, writeFilters } from './filterParams'
import type { BrowseFilters, ComparisonSelection } from './types'

export type Panel = 'saved' | 'compare' | null
/** The one panel a phone shows; desktop shows the list, detail and tray side by side. */
export type TopPanel = 'list' | 'detail' | 'tray'
type Route = {
  path: string
  selected: string | null
  filters: BrowseFilters
  /** The places in the open comparison. */
  compare: string[]
  /** The comparison was opened from the visitor's own selection, not from a link. */
  own: boolean
  panel: Panel
  top: TopPanel
}

function selectedFromPath(path: string) {
  const match = path.match(/^\/facilities\/(.+)$/)
  try { return match ? decodeURIComponent(match[1]) : null } catch { return null }
}

function compareFromSearch(search: string) {
  const ids = (new URLSearchParams(search).get('compare') ?? '').split(',').filter(id => id && id.length <= 500 && !id.includes('\u0000'))
  return [...new Set(ids)].slice(0, COMPARE_LIMIT)
}

function readRoute(): Route {
  const selected = selectedFromPath(location.pathname)
  const compare = compareFromSearch(location.search)
  const stored = (history.state ?? {}) as { panel?: Panel; top?: TopPanel; own?: boolean }
  const panel = compare.length >= 2 ? 'compare' : stored.panel === 'saved' ? 'saved' : null
  const top = stored.top ?? (selected ? 'detail' : panel ? 'tray' : 'list')
  return { path: location.pathname, selected, filters: filtersFromSearch(location.search), compare, own: stored.own === true, panel, top }
}

function withPlace(ids: string[], id: string, included: boolean) {
  if (included === ids.includes(id)) return ids
  if (!included) return ids.filter(item => item !== id)
  return ids.length < COMPARE_LIMIT ? [...ids, id] : ids
}

function urlFor({ selected, filters, compare, panel }: Route) {
  const url = new URL(location.href)
  url.pathname = selected ? `/facilities/${encodeURIComponent(selected)}` : '/'
  writeFilters(url.searchParams, filters)
  if (panel === 'compare') url.searchParams.set('compare', compare.join(','))
  else url.searchParams.delete('compare')
  return url.pathname + url.search.replaceAll('%2C', ',')
}

/** Saved ticks decide for saved places; the visitor's open comparison is the only record of unsaved ones. */
function initialSelection({ compare, own }: Route, saved: SavedStore) {
  const ticked = saved.entries.filter(entry => entry.cmp).map(entry => entry.id)
  if (!own) return ticked
  return [...new Set([...compare.filter(id => ticked.includes(id) || !saved.get(id)), ...ticked])].slice(0, COMPARE_LIMIT)
}

export function useWorkspace(saved: SavedStore) {
  const [route, setRoute] = useState(readRoute)
  const [compareChanged, setCompareChanged] = useState(false)
  const [ownIds, setOwnIds] = useState(() => initialSelection(route, saved))

  useEffect(() => {
    const restore = () => setRoute(readRoute())
    addEventListener('popstate', restore)
    return () => removeEventListener('popstate', restore)
  }, [])

  // Keeps the saved ticks on the visitor's own selection, once they change it.
  // Keyed on ids alone, so two open tabs cannot keep rewriting each other's ticks.
  const savedIds = JSON.stringify(saved.entries.map(entry => entry.id))
  useEffect(() => {
    if (!compareChanged) return
    for (const entry of saved.entries) {
      if (entry.cmp !== ownIds.includes(entry.id)) saved.update(entry.id, { cmp: ownIds.includes(entry.id) })
    }
  }, [compareChanged, ownIds, savedIds])

  const navigate = useCallback((change: Partial<Route>, mode: 'push' | 'replace') => {
    const current = readRoute()
    const next = { ...current, ...change }
    const state = { panel: next.panel, top: next.top, own: next.own }
    if (mode === 'push') history.pushState(state, '', urlFor(next))
    else history.replaceState(state, '', urlFor(next))
    setRoute(readRoute())
  }, [])

  function openPlace(id: string) {
    const current = readRoute()
    if (current.selected === id) navigate({ top: 'detail' }, 'replace')
    else navigate({ selected: id, top: 'detail' }, 'push')
  }

  const closePlace = () => navigate({ selected: null, top: readRoute().panel ? 'tray' : 'list' }, 'push')

  function openPanel(panel: Panel) {
    const current = readRoute()
    const top = panel ? 'tray' : current.selected ? 'detail' : 'list'
    if (current.panel === panel) navigate({ top }, 'replace')
    else if (panel === 'compare') navigate({ panel: ownIds.length < 2 ? 'saved' : panel, compare: ownIds, own: true, top }, 'push')
    else navigate({ panel, top }, 'push')
  }

  /** Edits what is on screen. Unless that came from a link, the result becomes the visitor's selection. */
  function updateCompare(change: (ids: string[]) => string[]) {
    const current = readRoute()
    const open = current.panel === 'compare'
    const next = change(open ? current.compare : ownIds)
    if (open) navigate({ compare: next, panel: next.length >= 2 ? 'compare' : 'saved' }, 'replace')
    if (open && !current.own) return
    setCompareChanged(true)
    setOwnIds(next)
  }

  /** Saving a place the visitor already compares stores its tick too. */
  function savePlace(id: string) {
    saved.save(id)
    if (ownIds.includes(id)) setCompareChanged(true)
  }

  const ids = route.panel === 'compare' ? route.compare : ownIds
  const comparison: ComparisonSelection = {
    ids,
    toggle: id => updateCompare(previous => withPlace(previous, id, !ids.includes(id))),
    clear: () => updateCompare(() => []),
  }

  return {
    ...route,
    comparison,
    /** The visitor changed the selection during this visit, rather than only restoring it. */
    compareChanged,
    savePlace,
    openPlace,
    closePlace,
    openPanel,
    showPanel: useCallback((top: TopPanel) => navigate({ top }, 'replace'), [navigate]),
    setFilters: useCallback((filters: BrowseFilters) => navigate({ filters }, 'replace'), [navigate]),
  }
}
