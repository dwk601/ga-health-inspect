import { useCallback, useState } from 'react'
import { toast } from '@ui-sdk/react/toast'
import { Bookmark, ChevronDown, ChevronLeft, Link, MapPin, Phone, X } from 'lucide-react'
import { AIUsageControl } from './AIUsage'
import { CommunityPanel } from './CommunityPanel'
import { GradeMark } from './GradeMark'
import { ScoreHistory } from './ScoreHistory'
import { correctedSummary, explainable, findingsConfirmed, InspectionVisit, latestVisit, plural, safeLink, visitScore, visitTriggerId } from './InspectionVisit'
import { describeGrade, describeScore, formatDate, formatScore } from './format'
import { facilityTitle, officialName } from './facilityName'
import { COMPARE_LIMIT, SAVED_STATUSES, type SavedStore } from './useSaved'
import type { Detail, Facility, FacilityDetailProps, SavedStatus } from './types'
import './detail.css'

function findingsSentence(detail: Detail) {
  const latest = latestVisit(detail)
  if (!latest) {
    return detail.inspections.length
      ? 'There is no detailed record of the latest listed inspection yet.'
      : 'No inspection records are available for this place.'
  }
  if (!findingsConfirmed(latest)) return 'Findings for the latest visit are not confirmed complete.'
  if (!latest.violations.length) return 'The source records no findings on the latest visit.'
  const corrected = correctedSummary(latest)
  return `${plural(latest.violations.length, 'finding')} on the latest visit${corrected ? `, ${corrected}` : ''}.`
}

function changeSentence(detail: Detail) {
  const latest = latestVisit(detail)
  const score = latest && visitScore(latest)
  if (!latest || score === null) return null
  const previous = detail.inspections.slice(detail.inspections.indexOf(latest) + 1)
    .find(visit => visit.evidence.source === latest.evidence.source && visitScore(visit) !== null)
  if (!previous) return null
  const change = score - visitScore(previous)!
  const when = formatDate(previous.inspectionDate) ?? 'the previous scored visit'
  if (!change) return `The score is the same as on ${when}.`
  return `The score is ${change > 0 ? 'up' : 'down'} ${plural(Math.abs(change), 'point')} from ${when}.`
}

function copyViewLink() {
  const copied = navigator.clipboard?.writeText(location.href) ?? Promise.reject(new Error('Clipboard unavailable'))
  copied.then(
    () => toast('Link copied'),
    () => toast('Copying is blocked here. Copy the address from your browser instead.'),
  )
}

function DetailBar({ id, saved, missing, onClose }: { id: string; saved: SavedStore; missing: boolean; onClose: () => void }) {
  const entry = saved.get(id)
  return <div className="detail-bar">
    <button type="button" className="detail-back" onClick={onClose}><ChevronLeft size={18} aria-hidden />Results</button>
    {(entry || !missing) && <button type="button" className="button detail-save" aria-pressed={!!entry} onClick={() => entry ? saved.remove(id) : saved.save(id)}>
      <Bookmark size={17} aria-hidden fill={entry ? 'currentColor' : 'none'} />{entry ? 'Saved' : 'Save'}
    </button>}
    {entry && <span className="select-wrap detail-status">
      <select aria-label="Saved status" value={entry.status} onChange={event => saved.update(id, { status: event.target.value as SavedStatus })}>
        {SAVED_STATUSES.map(status => <option key={status}>{status}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden />
    </span>}
    <button type="button" className="icon-action detail-copy" aria-label="Copy link to this view" title="Copy link" onClick={copyViewLink}><Link size={18} aria-hidden /></button>
    <button type="button" className="icon-action detail-close" aria-label="Close detail" title="Close" onClick={onClose}><X size={18} aria-hidden /></button>
  </div>
}

function Contact({ facility }: { facility: Facility }) {
  const mapLink = safeLink(facility.googlePlaces)
  if (!facility.phone && !mapLink) return null
  return <div className="contact-links">
    {facility.phone && <a href={`tel:${facility.phone.replace(/[^\d+]/g, '')}`}><Phone size={15} aria-hidden />{facility.phone}</a>}
    {mapLink && <a href={mapLink} target="_blank" rel="noreferrer">
      <MapPin size={15} aria-hidden />Directions<span className="sr-only"> (opens in a new tab)</span>
    </a>}
  </div>
}

function LatestResult({ facility }: { facility: Facility }) {
  const { lastInspectionGrade: grade, lastInspectionScore: score, scoreStatus } = facility
  const scored = scoreStatus === 'scored' && score !== null
  return <div className="verdict">
    <GradeMark grade={grade} status={scoreStatus} size={92} decorative />
    <span className="sr-only">{describeGrade(grade)}, {describeScore(score, scoreStatus)}</span>
    <span className={scored ? 'verdict-score' : 'verdict-unscored'} aria-hidden="true">
      {scored || scoreStatus === 'not_scored' ? formatScore(score, scoreStatus) : 'Score unavailable'}
    </span>
    <p>
      {!grade && <>No grade<br /></>}
      {scored && grade && <>out of 100<br /></>}
      Inspected<br />{formatDate(facility.lastInspectionDate) ?? 'date unavailable'}
    </p>
  </div>
}

function jumpToCommunity() {
  const heading = document.getElementById('community-title')
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
}

type RecordProps = Pick<FacilityDetailProps, 'id' | 'comparison' | 'onHelp' | 'mapped' | 'coordinates' | 'origin' | 'retryMap' | 'user' | 'reload' | 'onSignIn'> & { detail: Detail }

function DetailRecord({ id, detail, comparison, onHelp, user, reload, ...community }: RecordProps) {
  const { facility, inspections } = detail
  const [openVisits, setOpenVisits] = useState(() => new Set(inspections.slice(0, 1).map(visit => visit.id)))
  const compared = comparison.ids.includes(id)
  const full = !compared && comparison.ids.length >= COMPARE_LIMIT
  const change = changeSentence(detail)

  function setVisitOpen(visitId: string, open: boolean) {
    setOpenVisits(previous => {
      const next = new Set(previous)
      if (open) next.add(visitId)
      else next.delete(visitId)
      return next
    })
  }
  function showVisit(visitId: string) {
    setVisitOpen(visitId, true)
    const trigger = document.getElementById(visitTriggerId(visitId))
    trigger?.focus({ preventScroll: true })
    requestAnimationFrame(() => trigger?.scrollIntoView({ block: 'center' }))
  }

  return <>
    <p className="detail-address">
      {officialName(facility) && <>Listed as {officialName(facility)}<br /></>}
      {facility.permitType && <>{facility.permitType}<br /></>}
      {facility.address || 'Address unavailable'}
      {facility.county && <>, {facility.county} County</>}
    </p>
    <Contact facility={facility} />
    <LatestResult facility={facility} />
    <p className="detail-summary">{findingsSentence(detail)}{change && ` ${change}`}</p>
    <button type="button" className="link-button detail-help" onClick={onHelp}>How grades work</button>
    <div className="detail-actions">
      <button type="button" className="button" aria-pressed={compared} disabled={full} onClick={() => comparison.toggle(id)}>{compared ? 'Remove from comparison' : 'Add to comparison'}</button>
      <button type="button" className="button" onClick={jumpToCommunity}>Rate or comment</button>
    </div>
    {full && <p className="muted">Three is the most you can compare.</p>}
    {inspections.length > 0 && <>
      <h3>Score history</h3>
      <ScoreHistory inspections={inspections} onSelect={showVisit} />
    </>}
    <section className="inspection-history" aria-labelledby="inspections-title">
      <h3 id="inspections-title">Inspections</h3>
      {inspections.some(explainable) && <>
        <p className="muted">Optional AI explanations send selected public inspection records to the configured AI provider, not your account or device location. AI is offered only for confirmed, non-empty findings.</p>
        <AIUsageControl />
      </>}
      {!inspections.length && <p className="muted">No inspections on record.</p>}
      <ol className="visits">{inspections.map(visit => <InspectionVisit key={visit.id} facilityId={id} inspection={visit}
        open={openVisits.has(visit.id)} onOpenChange={open => setVisitOpen(visit.id, open)} />)}</ol>
    </section>
    <CommunityPanel key={`${id}-${user?.id ?? 'anonymous'}`} facilityId={id} average={detail.community} user={user} refresh={reload} {...community} />
  </>
}

export function FacilityDetail({ detail, error, missing, onClose, saved, ...record }: FacilityDetailProps) {
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => node?.focus({ preventScroll: true }), [])
  const { id, comparison, reload } = record
  const title = detail ? facilityTitle(detail.facility) : missing ? 'Place not found' : error ? 'Place unavailable' : 'Loading place…'
  return <article className="place-detail">
    <DetailBar id={id} saved={saved} missing={missing} onClose={onClose} />
    <div className="detail-body">
      <h2 id="facility-title" tabIndex={-1} ref={focusHeading}>{title}</h2>
      {(error || missing) && <div className="notice" role="alert">
        <p>{missing ? 'This place is no longer in the inspection records.' : error}</p>
        {!missing && <button type="button" className="button" onClick={reload}>Try again</button>}
        {missing && comparison.ids.includes(id) && <button type="button" className="button" onClick={() => comparison.toggle(id)}>Remove from comparison</button>}
      </div>}
      {detail && <DetailRecord key={detail.facility.id} detail={detail} {...record} />}
    </div>
  </article>
}
