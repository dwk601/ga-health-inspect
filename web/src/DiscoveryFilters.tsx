import { Toggle, ToggleGroup } from '@ui-sdk/react/toggle'
import { X } from 'lucide-react'
import { FilterSelect } from './FilterSelect'
import { GradeMark } from './GradeMark'
import { GRADES, SINCE_OPTIONS } from './filterParams'
import { countyLabel, placeTypeLabels } from './format'
import type { BrowseFilters, BrowseResponse, Grade, PlaceType, SinceDays } from './types'

const ANY = 'any'
const typeChoices = [{ value: ANY, label: 'Type' }, ...Object.entries(placeTypeLabels).map(([value, label]) => ({ value, label }))]
const sinceChoices = [{ value: ANY, label: 'Date' }, ...Object.entries(SINCE_OPTIONS).map(([value, label]) => ({ value, label }))]

type Change = (filters: BrowseFilters) => void

export function DiscoveryFilters({ filters, facets, onChange, onCounty }: {
  filters: BrowseFilters
  facets: BrowseResponse['facets'] | undefined
  onChange: Change
  onCounty: (county: string | undefined) => void
}) {
  const counties = [...new Set([...(filters.county ? [filters.county] : []), ...(facets?.counties ?? [])])]
  return <>
    <ToggleGroup multiple className="grades" aria-label="Grade" value={filters.grade ?? []}
      onValueChange={value => onChange({ ...filters, grade: GRADES.filter(grade => value.includes(grade)) })}>
      {GRADES.map((grade: Grade) => {
        const count = facets?.grades[grade]
        return <Toggle key={grade} value={grade} aria-label={count === undefined ? `Grade ${grade}` : `Grade ${grade}, ${count} ${count === 1 ? 'place' : 'places'}`}>
          <GradeMark grade={grade} size={24} decorative />
          <span>{count?.toLocaleString() ?? '–'}</span>
        </Toggle>
      })}
    </ToggleGroup>
    <FilterSelect marked label="County" className="county-select" value={filters.county ?? ANY}
      choices={[{ value: ANY, label: 'County' }, ...counties.map(county => ({ value: county, label: countyLabel(county) }))]}
      onChange={value => onCounty(value === ANY ? undefined : value)} />
    <FilterSelect marked label="Type of place" value={filters.type ?? ANY} choices={typeChoices}
      onChange={value => onChange({ ...filters, type: value === ANY ? undefined : value as PlaceType })} />
    <FilterSelect marked label="Last inspected" value={filters.since ? String(filters.since) : ANY} choices={sinceChoices}
      onChange={value => onChange({ ...filters, since: value === ANY ? undefined : Number(value) as SinceDays })} />
  </>
}

type Chip = { key: string; label: string; without: BrowseFilters }

export function filterChips(filters: BrowseFilters): Chip[] {
  const chips: Chip[] = (filters.grade ?? []).map(grade => ({
    key: `grade-${grade}`, label: `Grade ${grade}`, without: { ...filters, grade: filters.grade?.filter(item => item !== grade) },
  }))
  const add = (key: keyof BrowseFilters, label: string) => chips.push({ key, label, without: { ...filters, [key]: undefined } })
  if (filters.city) add('city', filters.city)
  if (filters.county) add('county', countyLabel(filters.county))
  if (filters.type) add('type', placeTypeLabels[filters.type])
  if (filters.since) add('since', `Past ${SINCE_OPTIONS[filters.since]}`)
  if (filters.name) add('name', `Name: ${filters.name}`)
  if (filters.address) add('address', `Address: ${filters.address}`)
  if (filters.permit) add('permit', `Permit: ${filters.permit}`)
  if (filters.minScore != null) add('minScore', `Score ≥ ${filters.minScore}`)
  if (filters.maxScore != null) add('maxScore', `Score ≤ ${filters.maxScore}`)
  return chips
}

/** Keeps the typed search and the sort, and drops every other filter. */
export function withoutFilters({ q, sort }: BrowseFilters): BrowseFilters {
  return { q, sort }
}

export function ActiveFilters({ filters, onChange }: { filters: BrowseFilters; onChange: Change }) {
  const chips = filterChips(filters)
  if (!chips.length) return null
  // The removed chip takes focus with it, so hand it to the next control.
  const remove = (next: BrowseFilters) => {
    onChange(next)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>('.active-filters button, #search')?.focus()
    })
  }
  return <div className="active-filters" role="group" aria-label="Active filters">
    {chips.map(chip => <button key={chip.key} type="button" aria-label={`Remove filter ${chip.label}`} onClick={() => remove(chip.without)}>
      {chip.label}<X size={14} aria-hidden />
    </button>)}
    <button type="button" className="link-button reset" onClick={() => remove(withoutFilters(filters))}>Reset</button>
  </div>
}
