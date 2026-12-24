import { useState, type ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { ActiveFilters, DiscoveryFilters, filterChips, withoutFilters } from './DiscoveryFilters'
import { FacilityList } from './FacilityList'
import { FilterSelect, type Choice } from './FilterSelect'
import { COMPARE_LIMIT, type SavedStore } from './useSaved'
import type { useBrowse } from './useBrowse'
import type { BrowseFilters, BrowseResponse, BrowseScope, ComparisonSelection, SortOrder, Summary } from './types'

type Browse = ReturnType<typeof useBrowse>

const defaultSort: Record<BrowseScope['kind'], SortOrder> = { state: 'recent', nearby: 'distance', area: 'area' }

function sortChoices(scope: BrowseScope, query: string | undefined): Choice[] {
  return [
    ...(scope.kind === 'nearby' ? [{ value: 'distance', label: 'Nearest' }] : []),
    ...(scope.kind === 'area' ? [{ value: 'area', label: 'Across the map' }] : []),
    { value: 'recent', label: 'Most recent' },
    ...(query ? [{ value: 'match', label: 'Best match' }] : []),
    { value: 'score-desc', label: 'Highest score' },
    { value: 'score-asc', label: 'Lowest score' },
    { value: 'name', label: 'Name' },
  ]
}

function countLabel(total: number) {
  return `${total.toLocaleString()} ${total === 1 ? 'place' : 'places'}`
}

function Skeleton() {
  return <div className="skeleton" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <div key={index}><i /><i /><i /></div>)}</div>
}

function NoResults({ result, scope, filters, onChange, onQuery, onShowAll }: {
  result: BrowseResponse
  scope: BrowseScope
  filters: BrowseFilters
  onChange: (filters: BrowseFilters) => void
  onQuery: (query: string) => void
  onShowAll: () => void
}) {
  const where = scope.kind === 'nearby' ? `within ${scope.radius} miles` : scope.kind === 'area' ? 'in this map area' : ''
  const hidden = result.hiddenByFilters
  const title = filters.q ? `Nothing matches “${filters.q.trim()}”` : filterChips(filters).length ? 'No places fit these filters' : where ? `No places ${where}` : 'No records loaded'
  const advice = hidden ? `Your filters are hiding ${hidden.toLocaleString()} ${hidden === 1 ? 'match' : 'matches'}.`
    : filters.q ? 'Try a shorter name, a street, or just the city.'
      : where ? 'Move the map or search all Georgia.' : 'There is nothing to show yet. Try again later.'
  return <div className="void">
    <h2>{title}</h2>
    <p>{advice}</p>
    <div>
      {hidden > 0 && <button type="button" className="link-button" onClick={() => onChange(withoutFilters(filters))}>Show {hidden === 1 ? 'it' : `all ${hidden.toLocaleString()}`} without filters</button>}
      {filters.q && <button type="button" className="link-button" onClick={() => onQuery('')}>Clear search</button>}
      <button type="button" className="link-button" onClick={onShowAll}>Show every place</button>
    </div>
  </div>
}

function ScopeNotes({ browse, scope, filters, onLeaveScope }: { browse: Browse; scope: BrowseScope; filters: BrowseFilters; onLeaveScope: () => void }) {
  const result = browse.current
  const unmapped = result && scope.kind === 'state' && result.total > result.mappedTotal ? result.total - result.mappedTotal : 0
  return <>
    {scope.kind !== 'state' && <p className="scope-note">
      {scope.kind === 'nearby' ? `Within ${scope.radius} miles.` : 'Places visible in the map area.'} Distances are straight-line, not travel distances. Places without a map location aren't included.
      {' '}<button type="button" className="link-button" onClick={() => { document.getElementById('results')?.focus(); onLeaveScope() }}>All Georgia</button>
    </p>}
    {filters.county && <p className="scope-note">County is based on map location. Places without a map location aren't included.</p>}
    {unmapped > 0 && filterChips(filters).length + (filters.q ? 1 : 0) > 0 && <p className="scope-note">{countLabel(unmapped)} without a map location {unmapped === 1 ? 'is' : 'are'} listed but not on the map.</p>}
  </>
}

function StaleNote({ result }: { result: BrowseResponse }) {
  return <p className="scope-note stale" role="status">The inspection source is unavailable. Showing records from {new Date(result.generatedAt).toLocaleString()}.</p>
}

export function ResultsPanel({ browse, recordsDiffer, onRefreshRecords, scope, filters, facilities, selected, hovered, saved, comparison, offerCompare, nearbyStatus, filtersOpen, more, onFiltersOpen, onChange, onCounty, onQuery, onShowAll, onLeaveScope, onSelect, onHover, onCompare }: {
  browse: Browse
  /** The open place and its row disagree; which of them is newer is unknown. */
  recordsDiffer: boolean
  onRefreshRecords: () => void
  scope: BrowseScope
  filters: BrowseFilters
  facilities: Summary[]
  selected: string | null
  hovered: string | null
  saved: SavedStore
  comparison: ComparisonSelection
  offerCompare: boolean
  nearbyStatus: ReactNode
  filtersOpen: boolean
  more: ReactNode
  onFiltersOpen: () => void
  onChange: (filters: BrowseFilters) => void
  onCounty: (county: string | undefined) => void
  onQuery: (query: string) => void
  onShowAll: () => void
  onLeaveScope: () => void
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  onCompare: () => void
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const shown = browse.current ?? browse.latest
  const updating = !browse.current && !browse.error
  // A previous search's empty result must not stand in for this one.
  const loading = updating && !shown?.total
  const chips = filterChips(filters)
  const sort = sortChoices(scope, filters.q)
  const chosenSort = sort.some(choice => choice.value === filters.sort) ? filters.sort! : defaultSort[scope.kind]
  const toggleMore = () => setMoreOpen(open => !open)
  return <section className="results" aria-label="Results" id="results" tabIndex={-1} data-filters-open={filtersOpen || undefined}>
    <div className="filters" id="filters">
      <DiscoveryFilters filters={filters} facets={shown?.facets} onChange={onChange} onCounty={onCounty} />
      <button type="button" className="link-button more-toggle phone-only" aria-expanded={moreOpen} onClick={toggleMore}>More filters and AI search</button>
    </div>
    <div className="more" hidden={!moreOpen}>{more}</div>
    <ActiveFilters filters={filters} onChange={onChange} />
    <div className="result-bar">
      <strong role="status">{loading ? 'Loading…' : browse.error ? 'Search unavailable' : countLabel(shown?.total ?? 0)}</strong>
      <FilterSelect label="Sort by" className="sort-select" choices={sort} value={chosenSort}
        onChange={value => onChange({ ...filters, sort: value === defaultSort[scope.kind] ? undefined : value as SortOrder })} />
      <button type="button" className="icon-action desktop-only" aria-label="More filters and AI search" title="More filters and AI search" aria-expanded={moreOpen} onClick={toggleMore}><SlidersHorizontal size={18} aria-hidden /></button>
      <button type="button" className="button phone-only filter-button" aria-expanded={filtersOpen} aria-controls="filters" onClick={onFiltersOpen}><SlidersHorizontal size={18} aria-hidden />{chips.length ? `Filter (${chips.length})` : 'Filter'}</button>
    </div>
    <div className="list" aria-busy={updating}>
      {nearbyStatus}
      {shown?.stale && <StaleNote result={shown} />}
      {recordsDiffer && <p className="scope-note" role="status">The open place and this list show different records. <button type="button" className="link-button" onClick={() => { document.getElementById('results')?.focus(); onRefreshRecords() }}>Refresh both</button></p>}
      <ScopeNotes browse={browse} scope={scope} filters={filters} onLeaveScope={onLeaveScope} />
      {browse.error ? <div className="void" role="alert"><p>{browse.error}</p><div><button type="button" className="button" onClick={browse.refresh}>Try again</button>{chips.length > 0 && <button type="button" className="link-button" onClick={() => onChange(withoutFilters(filters))}>Reset filters</button>}</div></div>
        : loading ? <Skeleton />
          : browse.current && !browse.current.total ? <NoResults result={browse.current} scope={scope} filters={filters} onChange={onChange} onQuery={onQuery} onShowAll={onShowAll} />
            : <FacilityList facilities={facilities} selected={selected} hovered={hovered} saved={saved} comparison={comparison} onSelect={onSelect} onHover={onHover} />}
      {browse.loadMoreError && <p className="scope-note" role="alert">{browse.loadMoreError}</p>}
      {browse.current?.nextOffset != null && <div className="show-more"><button type="button" className="button" disabled={browse.loadingMore} onClick={browse.loadMore}>{browse.loadingMore ? 'Loading…' : `Show ${Math.min(browse.current.limit, browse.current.total - facilities.length).toLocaleString()} more`}</button></div>}
    </div>
    {offerCompare && comparison.ids.length > 0 && <div className="compare-bar">
      <span>{comparison.ids.length} of {COMPARE_LIMIT} to compare</span>
      <button type="button" className="link-button" onClick={comparison.clear}>Clear</button>
      <button type="button" id="compare-open" className="button button-primary" disabled={comparison.ids.length < 2} onClick={onCompare}>Compare {comparison.ids.length}</button>
    </div>}
  </section>
}
