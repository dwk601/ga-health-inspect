import type { KeyboardEvent } from 'react'
import { Bookmark, Check, Columns2 } from 'lucide-react'
import { GradeMark } from './GradeMark'
import { COMPARE_LIMIT, type SavedStore } from './useSaved'
import { facilityLabel, facilityTitle, officialName } from './facilityName'
import { describeGrade, describeScore, formatDate, formatDistance, formatScore, placeTypeLabels } from './format'
import type { ComparisonSelection, Summary } from './types'

function moveBetweenRows(event: KeyboardEvent<HTMLUListElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('.row-open')]
  const current = (event.target as HTMLElement).closest('.row')?.querySelector<HTMLElement>('.row-open')
  if (!current) return
  event.preventDefault()
  rows[rows.indexOf(current) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

function Row({ facility, selected, hovered, saved, comparison, onSelect, onHover }: {
  facility: Summary
  selected: boolean
  hovered: boolean
  saved: SavedStore
  comparison: ComparisonSelection
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  const { id } = facility
  const isSaved = !!saved.get(id)
  const compared = comparison.ids.includes(id)
  const kind = facility.type ? placeTypeLabels[facility.type] : facility.permitType
  const inspected = formatDate(facility.lastInspectionDate)
  const official = officialName(facility)
  return <li className="row" data-current={selected || undefined} data-hovered={hovered || undefined}
    onPointerEnter={event => { if (event.pointerType !== 'touch') onHover(id) }} onPointerLeave={() => onHover(null)}
    onFocus={() => onHover(id)} onBlur={() => onHover(null)}>
    <button type="button" className="row-open" data-result={id} aria-current={selected || undefined} onClick={() => onSelect(id)}>
      <GradeMark grade={facility.lastInspectionGrade} status={facility.scoreStatus} decorative />
      <span className="row-text">
        <span className="row-name">{facilityTitle(facility)}</span>
        <span className="sr-only">, {describeGrade(facility.lastInspectionGrade)}, {describeScore(facility.lastInspectionScore, facility.scoreStatus)}</span>
        {official && <small>Listed as {official}</small>}
        <small>{[facility.city, kind].filter(Boolean).join(' · ') || facility.address || 'Address unavailable'}</small>
        <small>{facility.distanceMiles !== undefined && `${formatDistance(facility.distanceMiles)} away · `}{inspected ? `Inspected ${inspected}` : 'No inspection date'}</small>
      </span>
      <span className="row-score" data-status={facility.scoreStatus} aria-hidden>{formatScore(facility.lastInspectionScore, facility.scoreStatus)}</span>
    </button>
    <span className="row-actions">
      <button type="button" className="icon-action" aria-pressed={isSaved} aria-label={`Save ${facilityTitle(facility)}`} title={isSaved ? 'Remove from saved' : 'Save'}
        onClick={() => isSaved ? saved.remove(id) : saved.save(id)}><Bookmark size={18} fill={isSaved ? 'currentColor' : 'none'} aria-hidden /></button>
      <button type="button" className="icon-action" aria-pressed={compared} aria-label={`Compare ${facilityLabel(facility)}`} title="Compare"
        disabled={!compared && comparison.ids.length >= COMPARE_LIMIT} onClick={() => comparison.toggle(id)}>{compared ? <Check size={18} aria-hidden /> : <Columns2 size={18} aria-hidden />}</button>
    </span>
  </li>
}

export function FacilityList({ facilities, selected, hovered, ...actions }: {
  facilities: Summary[]
  selected: string | null
  hovered: string | null
  saved: SavedStore
  comparison: ComparisonSelection
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  return <ul className="facility-list" onKeyDown={moveBetweenRows}>
    {facilities.map(facility => <Row key={facility.id} facility={facility} selected={facility.id === selected} hovered={facility.id === hovered} {...actions} />)}
  </ul>
}
