import { useRef, useState, type ReactNode } from 'react'
import { Autocomplete, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteList } from '@ui-sdk/react/autocomplete'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { MapPin, Search, X } from 'lucide-react'
import { GradeMark } from './GradeMark'
import { facilityTitle } from './facilityName'
import { countyLabel, describeGrade } from './format'
import type { BrowseResponse, Summary } from './types'

type Suggestions = BrowseResponse['suggestions']
export type AreaKind = 'city' | 'county'

function highlight(text: string, query: string): ReactNode {
  const needle = query.trim().toLowerCase()
  const start = needle ? text.toLowerCase().indexOf(needle) : -1
  if (start < 0) return text
  return <>{text.slice(0, start)}<b>{text.slice(start, start + needle.length)}</b>{text.slice(start + needle.length)}</>
}

function startsAWord(place: Summary | undefined, query: string) {
  return !!place && ` ${facilityTitle(place).toLowerCase()}`.includes(` ${query.trim().toLowerCase()}`)
}

type Option = { key: string; kind: 'place'; place: Summary } | { key: string; kind: AreaKind; name: string; count: number }

function suggestionOptions(suggestions: Suggestions | null, query: string): Option[] {
  if (!suggestions || !query.trim()) return []
  const areas: Option[] = [
    ...suggestions.cities.map(city => ({ key: `city:${city.name}`, kind: 'city' as const, ...city })),
    ...suggestions.counties.map(county => ({ key: `county:${county.name}`, kind: 'county' as const, ...county })),
  ]
  const places: Option[] = suggestions.places.map(place => ({ key: `place:${place.id}`, kind: 'place', place }))
  const placesFirst = !suggestions.cities.length && startsAWord(suggestions.places[0], query)
  return placesFirst ? [...places, ...areas] : [...areas, ...places]
}

function SuggestionRow({ option, query }: { option: Option; query: string }) {
  if (option.kind !== 'place') {
    const name = option.kind === 'county' ? countyLabel(option.name) : option.name
    return <>
      <MapPin className="suggestion-pin" size={20} aria-hidden />
      <span>{highlight(name, query)}<small>{option.kind === 'city' ? 'City' : 'County'}, {option.count} {option.count === 1 ? 'place' : 'places'}</small></span>
    </>
  }
  const { place } = option
  return <>
    <GradeMark grade={place.lastInspectionGrade} status={place.scoreStatus} size={28} decorative />
    <span>
      <span className="sr-only">{describeGrade(place.lastInspectionGrade)}, </span>
      {highlight(facilityTitle(place), query)}
      <small>{highlight(place.address || 'Address unavailable', query)}</small>
    </span>
  </>
}

export function SearchBox({ value, suggestions, onChange, onPickPlace, onPickArea, onSubmit }: {
  value: string
  suggestions: Suggestions | null
  onChange: (value: string) => void
  onPickPlace: (id: string) => void
  onPickArea: (kind: AreaKind, name: string) => void
  onSubmit: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [wanted, setWanted] = useState(false)
  const options = suggestionOptions(suggestions, value)
  const open = wanted && options.length > 0
  useShortcut('/', event => {
    event.preventDefault()
    input.current?.focus()
    input.current?.select()
  })

  function pick(key: string) {
    const option = options.find(item => item.key === key)
    setWanted(false)
    if (option?.kind === 'place') onPickPlace(option.place.id)
    else if (option) onPickArea(option.kind, option.name)
  }

  return <div className="search" role="search">
    <Search className="search-icon" size={20} aria-hidden />
    <Autocomplete value={value} filter={false} openOnFocus open={open} onOpenChange={setWanted}
      onValueChange={(next, details) => {
        if (details.reason === 'item-press') { details.cancel(); pick(next) }
        else { setWanted(true); onChange(next) }
      }}>
      <AutocompleteInput ref={input} id="search" aria-label="Search by name, address, city or county" placeholder="Name, address, city or county" autoCapitalize="off" spellCheck={false} enterKeyHint="search"
        onKeyDown={event => {
          if (event.key === 'Enter' && !open) onSubmit()
          if (event.key === 'Escape' && !open && value) { event.preventDefault(); event.stopPropagation(); onChange('') }
        }} />
      <AutocompleteContent className="popup suggestions" sideOffset={6}>
        <AutocompleteList aria-label="Suggestions">
          {options.map(option => <AutocompleteItem key={option.key} value={option.key} label={option.key} className="suggestion">
            <SuggestionRow option={option} query={value} />
          </AutocompleteItem>)}
        </AutocompleteList>
      </AutocompleteContent>
    </Autocomplete>
    {value && <button type="button" className="icon-action search-clear" aria-label="Clear search" onClick={() => { onChange(''); input.current?.focus() }}><X size={20} aria-hidden /></button>}
  </div>
}
