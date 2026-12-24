import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { toast } from '@ui-sdk/react/toast'
import { Link, X } from 'lucide-react'
import { AIUsageControl } from './AIUsage'
import { getDetail } from './api'
import { GradeMark } from './GradeMark'
import { InspectionExplanation } from './InspectionExplanation'
import { ScoreSparkline } from './ScoreHistory'
import { correctedSummary, explainable, Findings, findingsConfirmed, findingsCount, FindingsStatus, latestVisit, plural, safeLink, visitScore } from './InspectionVisit'
import { describeGrade, describeScore, formatDate, formatScore, placeTypeLabels } from './format'
import { facilityLabel, facilityTitle } from './facilityName'
import type { SavedStore } from './useSaved'
import type { Detail, FacilityCompareProps, Inspection } from './types'
import './detail.css'
import './saved.css'

type ComparisonItem = { id: string; detail: Detail | null; error: string }
type Column = ComparisonItem & { detail: Detail; latest: Inspection | null }

function useComparisonRecords(ids: string[]) {
  const key = JSON.stringify(ids)
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<{ key: string; items: ComparisonItem[] } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const selected = JSON.parse(key) as string[]
    // URL parsing and selection both cap this at three unique public records.
    void Promise.all(selected.map(async id => {
      try { return { id, detail: await getDetail(id, controller.signal), error: '' } }
      catch (error) { return { id, detail: null, error: (error as Error).message } }
    })).then(items => { if (!controller.signal.aborted) setState({ key, items }) })
    return () => controller.abort()
  }, [key, version])
  return { items: state?.key === key ? state.items : ids.map(id => ({ id, detail: null, error: '' })), retry: () => { setState(null); setVersion(value => value + 1) } }
}

const NO_LATEST = 'No detailed record'

function averageScore({ detail }: Column) {
  const scores = detail.inspections.map(visitScore).filter(score => score !== null)
  if (!scores.length) return 'No scored visits'
  const average = Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)
  return `${average} over ${plural(scores.length, 'scored visit')}`
}

function correctedOnSite({ latest }: Column) {
  if (!latest) return NO_LATEST
  if (findingsConfirmed(latest) && !latest.violations.length) return 'Nothing to correct'
  return correctedSummary(latest) ?? 'Not reported'
}

function latestFindings({ latest }: Column) {
  if (!latest) return NO_LATEST
  return <>
    <p className="compare-count">{findingsCount(latest)}</p>
    <FindingsStatus inspection={latest} />
    <Findings violations={latest.violations} />
  </>
}

function originalReport({ detail, latest }: Column) {
  const report = safeLink(latest?.printableUrl ?? null)
  if (!report) return 'Not available'
  return <a href={report} target="_blank" rel="noreferrer">Original inspection report<span className="sr-only"> for {facilityTitle(detail.facility)} (opens in a new tab)</span></a>
}

function visitorRating({ detail }: Column) {
  const { ratingAverage, ratingCount } = detail.community
  const average = ratingAverage == null ? 'No average yet' : `${ratingAverage.toFixed(1)} of 5`
  return `${average} · ${plural(ratingCount, 'rating')}`
}

function comparisonRows(saved: SavedStore): [string, (column: Column) => ReactNode][] {
  return [
    ['Last inspected', ({ detail }) => formatDate(detail.facility.lastInspectionDate) ?? 'Date unavailable'],
    ['Score history', ({ detail }) => <ScoreSparkline inspections={detail.inspections} />],
    ['Average score', averageScore],
    ['Latest findings', latestFindings],
    ['Corrected on site', correctedOnSite],
    ['Purpose', ({ latest }) => latest ? latest.purpose || 'Unavailable' : NO_LATEST],
    ['Original report', originalReport],
    ['Type and city', ({ detail: { facility } }) => <>{facility.type ? placeTypeLabels[facility.type] : 'Type unavailable'}<br />{facility.city ?? 'City unavailable'}</>],
    ['Permit type', ({ detail }) => detail.facility.permitType || 'Unavailable'],
    ['Address', ({ detail }) => detail.facility.address || 'Address unavailable'],
    ['Visitor rating', visitorRating],
    ['Your status', ({ id }) => saved.get(id)?.status ?? <span className="muted">Not saved</span>],
    ['Your note', ({ id }) => saved.get(id)?.note || <span className="muted">No note</span>],
  ]
}

function shareComparison(ids: string[]) {
  const url = new URL(`/?${new URLSearchParams({ compare: ids.join(',') })}`, location.origin).href
  const copied = navigator.clipboard?.writeText(url) ?? Promise.reject(new Error('Clipboard unavailable'))
  copied.then(
    () => toast('Comparison link copied'),
    () => toast(`Copying is blocked here. The link is ${url}`),
  )
}

function ColumnHeading({ item, index, onOpen, onRemove, retry }: {
  item: ComparisonItem; index: number; onOpen: (id: string) => void; onRemove: (id: string) => void; retry: () => void
}) {
  if (!item.detail) {
    return <>
      <span className="compare-name">Place {index + 1}</span>
      {item.error ? <>
        <p role="status">{item.error}</p>
        <button type="button" className="link-button" onClick={retry}>Reload records</button>
        <button type="button" className="link-button" onClick={() => onRemove(item.id)}>Remove missing place</button>
      </> : <p className="muted">Loading inspection…</p>}
    </>
  }
  const { facility } = item.detail
  return <>
    <span className="compare-result">
      <GradeMark grade={facility.lastInspectionGrade} status={facility.scoreStatus} size={44} decorative />
      <span className="sr-only">{describeGrade(facility.lastInspectionGrade)}, {describeScore(facility.lastInspectionScore, facility.scoreStatus)}</span>
      <span className={facility.scoreStatus === 'not_scored' ? 'compare-unscored' : 'compare-score'} aria-hidden="true">{formatScore(facility.lastInspectionScore, facility.scoreStatus)}</span>
    </span>
    <button type="button" className="link-button compare-name" onClick={() => onOpen(item.id)}>{facilityTitle(facility)}</button>
    <button type="button" className="link-button compare-remove" aria-label={`Remove ${facilityLabel(facility)} from comparison`} onClick={() => onRemove(item.id)}>Remove</button>
  </>
}

function AIDifferences({ columns, complete }: { columns: Column[]; complete: boolean }) {
  const visits = columns.flatMap(({ id, latest }) => latest && explainable(latest)
    ? [{ facilityId: id, inspectionId: latest.id, contentHash: latest.contentHash }]
    : [])
  if (!complete || visits.length !== columns.length) {
    return <p className="muted">AI differences are available only when all selected inspections have confirmed, non-empty findings. The records above remain usable without AI.</p>
  }
  return <>
    <AIUsageControl />
    <InspectionExplanation key={JSON.stringify(visits)} selections={visits} task="compare" />
  </>
}

export function FacilityCompare({ saved, comparison, onOpen, onBack, onClose }: FacilityCompareProps) {
  const { items, retry } = useComparisonRecords(comparison.ids)
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => node?.focus({ preventScroll: true }), [])
  const columns = items.flatMap(item => item.detail ? [{ ...item, detail: item.detail, latest: latestVisit(item.detail) }] : [])
  const byId = new Map(columns.map(column => [column.id, column]))

  return <section className="compare" aria-labelledby="comparison-title">
    <header className="panel-head">
      <h2 id="comparison-title" tabIndex={-1} ref={focusHeading}>Comparing {items.length} places</h2>
      <button type="button" className="link-button compare-clear" onClick={comparison.clear}>Clear comparison</button>
      <button type="button" className="icon-action compare-share" aria-label="Copy comparison link" title="Copy comparison link" onClick={() => shareComparison(comparison.ids)}><Link size={18} aria-hidden /></button>
      <button type="button" className="button" onClick={onBack}>Back to saved</button>
      <button type="button" className="icon-action" aria-label="Close comparison" title="Close" onClick={onClose}><X size={18} aria-hidden /></button>
    </header>
    <table className="compare-table" role="table" style={{ '--columns': items.length } as React.CSSProperties}>
      <thead role="rowgroup">
        <tr role="row">
          <th className="compare-corner" role="columnheader" scope="col"><span className="sr-only">Detail</span></th>
          {items.map((item, index) => <th key={item.id} role="columnheader" scope="col">
            <ColumnHeading item={item} index={index} onOpen={onOpen} onRemove={comparison.toggle} retry={retry} />
          </th>)}
        </tr>
      </thead>
      <tbody role="rowgroup">{comparisonRows(saved).map(([label, render]) => <tr key={label} role="row">
        <th role="rowheader" scope="row">{label}</th>
        {items.map(item => {
          const column = byId.get(item.id)
          return <td key={item.id} role="cell">{column ? render(column) : '—'}</td>
        })}
      </tr>)}</tbody>
    </table>
    <div className="compare-notes">
      <p className="muted">Latest recorded inspection for each place. Scores may use different permit scales; this is not a ranking or an assessment of current safety. Visitor ratings are separate from inspection scores.</p>
      <AIDifferences columns={columns} complete={columns.length === items.length} />
    </div>
  </section>
}
