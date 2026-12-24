import { useCallback, useEffect, useState } from 'react'
import { COMPARE_LIMIT, type SavedStore } from './useSaved'
import { filtersFromSearch, writeFilters } from './filterParams'
import type { BrowseFilters, ComparisonSelection } from './types'

export type Panel = 'saved' | 'compare' | null
/** The one panel a phone shows; desktop shows the list, detail and tray side by side. */
export type TopPanel = 'list' | 'detail' | 'tray'
type Route = { path: string; selected: string | null; filters: BrowseFilters; compare: string[]; panel: Panel; top: TopPanel }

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
  const stored = (history.state ?? {}) as { panel?: Panel; top?: TopPanel }
  const panel = compare.length >= 2 ? 'compare' : stored.panel === 'saved' ? 'saved' : null
  const top = stored.top ?? (selected ? 'detail' : panel ? 'tray' : 'list')
  return { path: location.pathname, selected, filters: filtersFromSearch(location.search), compare, panel, top }
}

function urlFor({ selected, filters, compare, panel }: Route) {
  const url = new URL(location.href)
  url.pathname = selected ? `/facilities/${encodeURIComponent(selected)}` : '/'
  writeFilters(url.searchParams, filters)
  if (panel === 'compare') url.searchParams.set('compare', compare.join(','))
  else url.searchParams.delete('compare')
  return url.pathname + url.search.replaceAll('%2C', ',')
}

export function useWorkspace(saved: SavedStore) {
  const [route, setRoute] = useState(readRoute)
  const [compareChanged, setCompareChanged] = useState(false)
  const [compareIds, setCompareIds] = useState(() => {
    const shared = compareFromSearch(location.search)
    return shared.length ? shared : saved.entries.filter(entry => entry.cmp).map(entry => entry.id)
  })

  useEffect(() => {
    const restore = () => {
      const next = readRoute()
      if (next.compare.length) setCompareIds(next.compare)
      setRoute(next)
    }
    addEventListener('popstate', restore)
    return () => removeEventListener('popstate', restore)
  }, [])

  // Keeps the saved ticks on the visitor's own selection, never on one that only came from a link.
  // Keyed on ids alone, so two open tabs cannot keep rewriting each other's ticks.
  const savedIds = JSON.stringify(saved.entries.map(entry => entry.id))
  useEffect(() => {
    if (!compareChanged) return
    for (const entry of saved.entries) {
      if (entry.cmp !== compareIds.includes(entry.id)) saved.update(entry.id, { cmp: compareIds.includes(entry.id) })
    }
  }, [compareChanged, compareIds, savedIds])

  const navigate = useCallback((change: Partial<Route>, mode: 'push' | 'replace') => {
    const current = readRoute()
    const next = { ...current, ...change }
    const state = { panel: next.panel, top: next.top }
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

  function openPanel(panel: Panel, ids = compareIds) {
    const current = readRoute()
    const top = panel ? 'tray' : current.selected ? 'detail' : 'list'
    navigate({ panel: panel === 'compare' && ids.length < 2 ? 'saved' : panel, compare: ids, top }, current.panel === panel ? 'replace' : 'push')
  }

  function updateCompare(ids: string[]) {
    setCompareChanged(true)
    setCompareIds(ids)
    if (readRoute().panel === 'compare') navigate({ compare: ids, panel: ids.length >= 2 ? 'compare' : 'saved' }, 'replace')
  }

  const comparison: ComparisonSelection = {
    ids: compareIds,
    toggle: id => {
      if (compareIds.includes(id)) updateCompare(compareIds.filter(item => item !== id))
      else if (compareIds.length < COMPARE_LIMIT) updateCompare([...compareIds, id])
    },
    clear: () => updateCompare([]),
  }

  return {
    ...route,
    comparison,
    /** The visitor changed the selection during this visit, rather than only restoring it. */
    compareChanged,
    openPlace,
    closePlace,
    openPanel,
    showPanel: useCallback((top: TopPanel) => navigate({ top }, 'replace'), [navigate]),
    setFilters: useCallback((filters: BrowseFilters) => navigate({ filters }, 'replace'), [navigate]),
  }
}
