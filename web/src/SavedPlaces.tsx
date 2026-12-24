import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Trash2, X } from 'lucide-react'
import { forgetFacilities, lookupFacilities } from './api'
import { GradeMark } from './GradeMark'
import { describeGrade, describeScore, formatDate, formatScore } from './format'
import { facilityTitle } from './facilityName'
import { COMPARE_LIMIT, NOTE_LIMIT, SAVED_STATUSES } from './useSaved'
import type { Facility, SavedPlacesProps, SavedStatus } from './types'
import './detail.css'
import './saved.css'

type Lookup = { facilities: Map<string, Facility>; loading: boolean; error: string }

function useFacilities(ids: string[]) {
  const key = JSON.stringify(ids)
  const [version, setVersion] = useState(0)
  const [lookup, setLookup] = useState<Lookup>({ facilities: new Map(), loading: true, error: '' })
  useEffect(() => {
    const controller = new AbortController()
    setLookup(previous => ({ ...previous, loading: true, error: '' }))
    lookupFacilities(JSON.parse(key) as string[], controller.signal).then(
      facilities => {
        if (!controller.signal.aborted) setLookup({ facilities: new Map(facilities.map(facility => [facility.id, facility])), loading: false, error: '' })
      },
      (error: Error) => {
        if (!controller.signal.aborted) setLookup(previous => ({ ...previous, loading: false, error: error.message }))
      },
    )
    return () => controller.abort()
  }, [key, version])
  function retry(id: string) {
    forgetFacilities([id])
    setVersion(value => value + 1)
  }
  return { ...lookup, retry }
}

function hint(count: number, compared: number, visitOnly: boolean) {
  if (visitOnly) return 'Kept for this visit only, because this browser blocks storage'
  if (compared >= COMPARE_LIMIT) return 'Three is the most you can compare'
  return count && compared < 2 ? 'Tick two or three to compare' : ''
}

export function SavedPlaces({ saved, comparison, onOpen, onCompare, onClose }: SavedPlacesProps) {
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => node?.focus({ preventScroll: true }), [])
  const ids = [...new Set([...saved.entries.map(entry => entry.id), ...comparison.ids])]
  const { facilities, loading, error, retry } = useFacilities(ids)
  const compared = comparison.ids.length

  function remove(id: string, index: number) {
    const next = ids[index + 1] ?? ids[index - 1]
    const target = document.getElementById(next ? `remove-${next}` : 'saved-title')
    if (comparison.ids.includes(id)) comparison.toggle(id)
    saved.remove(id)
    target?.focus({ preventScroll: true })
  }

  return <section className="saved" aria-labelledby="saved-title">
    <header className="panel-head">
      <h2 id="saved-title" tabIndex={-1} ref={focusHeading}>Saved places</h2>
      <p className="panel-hint" role="status">{hint(ids.length, compared, saved.visitOnly)}</p>
      {ids.length > 0 && <button type="button" className={`button ${compared > 1 ? 'button-primary' : ''}`} disabled={compared < 2} onClick={onCompare}>Compare{compared ? ` ${compared}` : ''}</button>}
      <button type="button" className="icon-action" aria-label="Close saved places" title="Close" onClick={onClose}><X size={18} aria-hidden /></button>
    </header>
    {error && <p className="panel-error" role="alert">{error}</p>}
    {!ids.length ? <div className="saved-empty">
      <h3>Nothing saved yet</h3>
      <p className="muted">Save any place to keep it here with a status and a note. Save two or more to compare them.</p>
    </div> : <table className="saved-table" role="table">
      <thead role="rowgroup">
        <tr role="row">
          {['Compare', 'Grade', 'Place', 'Inspected', 'Status', 'Note', 'Remove'].map(label =>
            <th key={label} role="columnheader" scope="col" data-column={label.toLowerCase()}>{label === 'Remove' ? <span className="sr-only">{label}</span> : label}</th>)}
        </tr>
      </thead>
      <tbody role="rowgroup">{ids.map((id, index) => {
        const facility = facilities.get(id)
        const entry = saved.get(id)
        const name = facility ? facilityTitle(facility) : loading ? 'Loading place…' : 'Unavailable place'
        const label = facility ? name : `${name} ${index + 1}`
        const checked = comparison.ids.includes(id)
        return <tr key={id} role="row">
          <td role="cell" data-column="compare">
            <label className="compare-check">
              <input type="checkbox" checked={checked} disabled={!checked && compared >= COMPARE_LIMIT} onChange={() => comparison.toggle(id)} aria-label={`Compare ${label}`} />
            </label>
          </td>
          <td role="cell" data-column="grade">
            {facility && <>
              <GradeMark grade={facility.lastInspectionGrade} status={facility.scoreStatus} size={32} decorative />
              <span className="sr-only">{describeGrade(facility.lastInspectionGrade)}, {describeScore(facility.lastInspectionScore, facility.scoreStatus)}</span>
            </>}
          </td>
          <td role="cell" data-column="place">
            {facility ? <button type="button" className="saved-open" onClick={() => onOpen(id)}>
              <strong>{name}</strong>
              <small>{[formatScore(facility.lastInspectionScore, facility.scoreStatus), facility.city].filter(Boolean).join(' · ')}</small>
            </button> : <div className="saved-missing">
              <strong>{name}</strong>
              {!loading && <button type="button" className="link-button" onClick={() => retry(id)} aria-label={`Retry ${label}`}>Retry</button>}
            </div>}
          </td>
          <td role="cell" data-column="inspected">{facility && (formatDate(facility.lastInspectionDate) ?? 'Date unavailable')}</td>
          <td role="cell" data-column="status">
            {entry ? <span className="select-wrap">
              <select aria-label={`Status for ${label}`} value={entry.status} onChange={event => saved.update(id, { status: event.target.value as SavedStatus })}>
                {SAVED_STATUSES.map(status => <option key={status}>{status}</option>)}
              </select>
              <ChevronDown size={16} aria-hidden />
            </span> : <button type="button" className="button" onClick={() => saved.save(id)} aria-label={`Save ${label}`}>Save</button>}
          </td>
          <td role="cell" data-column="note">
            {entry && <input type="text" value={entry.note} maxLength={NOTE_LIMIT} placeholder="Add a note" aria-label={`Note for ${label}`} onChange={event => saved.update(id, { note: event.target.value })} />}
          </td>
          <td role="cell" data-column="remove">
            <button type="button" id={`remove-${id}`} className="icon-action" aria-label={`Remove ${label}`} title="Remove" onClick={() => remove(id, index)}><Trash2 size={17} aria-hidden /></button>
          </td>
        </tr>
      })}</tbody>
    </table>}
  </section>
}
