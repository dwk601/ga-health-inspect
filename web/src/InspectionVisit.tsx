import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Check, ChevronDown, ExternalLink, Minus } from 'lucide-react'
import { GradeMark } from './GradeMark'
import { InspectionExplanation } from './InspectionExplanation'
import { describeGrade, describeScore, formatDate, formatScore, formatTime, letterGrade } from './format'
import type { Detail, Inspection, Violation } from './types'

export function safeLink(value: string | null) {
  try {
    const url = new URL(value || '')
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

export function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function visitScore(inspection: Inspection) {
  return inspection.scoreStatus === 'scored' ? inspection.score : null
}

/** Null when the listing is newer than the detailed history, so an older visit never stands in for it. */
export function latestVisit({ facility, inspections }: Detail) {
  return inspections.find(inspection => inspection.id === facility.latestInspectionId) ?? null
}

export function findingsConfirmed(inspection: Inspection) {
  return inspection.evidence.findingsStatus === 'available'
}

export function explainable(inspection: Inspection) {
  return findingsConfirmed(inspection) && inspection.violations.length > 0
}

/** Null unless the source reports correction for at least one confirmed finding. */
export function correctedSummary(inspection: Inspection) {
  if (!findingsConfirmed(inspection)) return null
  const total = inspection.violations.length
  const reported = inspection.violations.filter(finding => finding.corrected !== null).length
  if (!reported) return null
  const corrected = inspection.violations.filter(finding => finding.corrected === true).length
  return reported === total
    ? `${corrected} of ${total} corrected on site`
    : `${corrected} recorded as corrected on site, not reported for ${total - reported}`
}

export function findingsCount(inspection: Inspection) {
  const count = inspection.violations.length
  if (findingsConfirmed(inspection)) return count ? plural(count, 'finding') : 'no findings'
  return count ? `${plural(count, 'finding')}, not confirmed complete` : 'findings not confirmed'
}

export function FindingsStatus({ inspection }: { inspection: Inspection }) {
  const copy = {
    available: inspection.violations.length ? 'Findings available for this inspection.' : 'The source records no findings for this inspection.',
    incomplete: 'Some findings may be missing from this inspection snapshot.',
    unavailable: 'Findings completeness is unavailable.',
    not_fetched: 'Findings have not been retrieved.',
    failed: 'Findings could not be retrieved.',
    refresh_failed: 'Refresh failed. These are retained findings, not confirmed current to this listing.',
    pending_refresh: 'The listing changed. Retained findings are awaiting refresh.',
  }
  return <p className="evidence-status">{inspection.evidence.source === 'gnr' ? 'County source. ' : 'State source. '}{copy[inspection.evidence.findingsStatus]}</p>
}

function Finding({ finding }: { finding: Violation }) {
  return <li>
    <div className="finding-head">
      <strong>{finding.codeTitle || finding.regulation || 'Finding'}</strong>
      {finding.points !== null && <span className="finding-points">
        {finding.points > 0 ? <><span className="sr-only">Points deducted </span>−{finding.points}</> : plural(finding.points, 'point')}
      </span>}
    </div>
    {finding.codeTitle && finding.regulation && <p className="finding-note">{finding.regulation}</p>}
    {finding.notes && <p className="finding-note">{finding.notes}</p>}
    {finding.corrected === true && <p className="finding-flag"><Check size={15} aria-hidden />Corrected on site</p>}
    {finding.corrected === false && <p className="finding-flag muted"><Minus size={15} aria-hidden />Not corrected on site</p>}
    {finding.repeat === true && <p className="finding-flag">Repeat finding</p>}
  </li>
}

export function Findings({ violations }: { violations: Violation[] }) {
  if (!violations.length) return null
  return <ul className="findings">{violations.map(finding => <Finding key={finding.sourceKey} finding={finding} />)}</ul>
}

function ReportStatus({ inspection }: { inspection: Inspection }) {
  const { reportStatus, reportAttemptedAt } = inspection.evidence
  if (reportStatus === 'available' || reportStatus === 'external') return null
  const problem = {
    not_fetched: 'not retrieved',
    refresh_failed: 'refresh failed; retained report fields shown',
    failed: 'retrieval failed',
  }[reportStatus]
  return <p className="evidence-status">Printable report: {problem}.{reportAttemptedAt && ` Last attempt ${new Date(reportAttemptedAt).toLocaleString()}.`}</p>
}

export function visitTriggerId(inspectionId: string) {
  return `visit-${inspectionId}`
}

export function InspectionVisit({ facilityId, inspection, open, onOpenChange }: {
  facilityId: string
  inspection: Inspection
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const report = safeLink(inspection.printableUrl)
  const times = [formatTime(inspection.timeIn), formatTime(inspection.timeOut)].filter(Boolean).join('–')
  const sourceGrade = inspection.grade && !letterGrade(inspection.grade) && `Source grade ${inspection.grade}`
  const visit = [sourceGrade, times, inspection.inspector && `Inspector ${inspection.inspector}`].filter(Boolean).join(' · ')
  return <li>
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger id={visitTriggerId(inspection.id)} className="visit-trigger">
        <GradeMark grade={inspection.grade} status={inspection.scoreStatus} size={28} decorative />
        <span className="visit-name">
          <strong>{formatDate(inspection.inspectionDate) ?? 'Date unavailable'}</strong>
          <small>{inspection.purpose || 'Inspection'}, {findingsCount(inspection)}</small>
        </span>
        <span className="visit-score">
          <span className="sr-only">{describeGrade(inspection.grade)}, {describeScore(visitScore(inspection), inspection.scoreStatus)}</span>
          <span aria-hidden="true">{formatScore(inspection.score, inspection.scoreStatus)}</span>
        </span>
        <ChevronDown className="visit-chevron" size={16} aria-hidden />
      </CollapsibleTrigger>
      <CollapsiblePanel hiddenUntilFound className="visit-panel">
        {visit && <p className="muted">{visit}</p>}
        <FindingsStatus inspection={inspection} />
        <Findings violations={inspection.violations} />
        {inspection.comments && <>
          <h4>Inspector comments</h4>
          <p className="inspector-comments">{inspection.comments}</p>
        </>}
        {explainable(inspection)
          ? <InspectionExplanation key={inspection.contentHash} selections={[{ facilityId, inspectionId: inspection.id, contentHash: inspection.contentHash }]} />
          : <p className="evidence-status">AI explanation unavailable: {findingsConfirmed(inspection) ? 'no findings to explain.' : 'source findings are not confirmed complete.'}</p>}
        <ReportStatus inspection={inspection} />
        {report && <a className="report-link" href={report} target="_blank" rel="noreferrer">
          Inspection report
          <ExternalLink size={13} aria-hidden />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>}
      </CollapsiblePanel>
    </Collapsible>
  </li>
}
