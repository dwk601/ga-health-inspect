import { useCallback } from 'react'
import { GradeMark } from './GradeMark'
import { visitScore } from './InspectionVisit'
import { describeGrade, describeScore, formatDate } from './format'
import type { Inspection } from './types'

const GRADE_LINES = [90, 80, 70]

function scoreScale(scores: number[]) {
  const high = Math.max(100, ...scores)
  const low = Math.min(60, ...scores.map(score => score - 6))
  /** Percent from the top. */
  return (score: number) => ((high - score) / (high - low)) * 100
}

/** Consecutive scored visits form a line; a visit without a score breaks it. */
function lineSegments(scores: (number | null)[], x: (index: number) => number, y: (score: number) => number) {
  const segments: string[][] = [[]]
  scores.forEach((score, index) => {
    if (score === null) segments.push([])
    else segments[segments.length - 1].push(`${x(index)},${y(score)}`)
  })
  return segments.filter(points => points.length > 1).map(points => points.join(' '))
}

function axisDate(date: string | null) {
  const label = formatDate(date)
  return label && date ? `${label.replace(/, \d{4}$/, '')} ’${date.slice(2, 4)}` : 'No date'
}

/** `inspections` are newest first, as the server sends them. */
export function ScoreHistory({ inspections, onSelect }: { inspections: Inspection[]; onSelect: (id: string) => void }) {
  const showNewest = useCallback((node: HTMLDivElement | null) => { if (node) node.scrollLeft = node.scrollWidth }, [])
  const visits = [...inspections].reverse()
  const scores = visits.map(visitScore)
  const known = scores.filter(score => score !== null)
  if (!known.length) return <p className="muted">No scores to chart.</p>
  const x = (index: number) => ((index + 0.5) / visits.length) * 100
  const y = scoreScale(known)
  return <div className="chart" role="group" aria-label="Score history, oldest to newest">
    <div className="chart-scroll" ref={showNewest}>
      <div className="chart-canvas" style={{ minWidth: `${visits.length * 56}px` }}>
        <div className="chart-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {GRADE_LINES.map(score => <line key={score} className="chart-grid" x1="0" x2="100" y1={y(score)} y2={y(score)} />)}
            {lineSegments(scores, x, y).map(points => <polyline key={points} className="chart-line" points={points} />)}
          </svg>
          {visits.map((visit, index) => {
            const score = scores[index]
            const date = formatDate(visit.inspectionDate) ?? 'Date unavailable'
            return <button key={visit.id} type="button" className="chart-point" data-gap={score === null || undefined}
              style={{ left: `${x(index)}%`, top: score === null ? '100%' : `${y(score)}%` }}
              aria-label={`${date}: ${describeGrade(visit.grade)}, ${describeScore(score, visit.scoreStatus)}. Show this visit`}
              onClick={() => onSelect(visit.id)}>
              {score !== null && <GradeMark grade={visit.grade} status={visit.scoreStatus} size={20} decorative />}
              <span aria-hidden="true">{score ?? '—'}</span>
            </button>
          })}
        </div>
        <div className="chart-dates" aria-hidden="true">
          {visits.map(visit => <span key={visit.id}>{axisDate(visit.inspectionDate)}</span>)}
        </div>
      </div>
    </div>
    <div className="chart-scale" aria-hidden="true">
      {GRADE_LINES.map(score => <span key={score} style={{ top: `${y(score)}%` }}>{score}</span>)}
    </div>
  </div>
}

export function ScoreSparkline({ inspections }: { inspections: Inspection[] }) {
  const scores = [...inspections].reverse().map(visitScore)
  const known = scores.filter(score => score !== null)
  if (!known.length) return <span className="muted">No scores to chart</span>
  const x = (index: number) => scores.length === 1 ? 4 : 4 + (index * 192) / (scores.length - 1)
  const high = Math.max(100, ...known)
  const low = Math.min(50, ...known)
  const y = (score: number) => 4 + ((high - score) / (high - low)) * 32
  const last = scores.length - 1
  const latest = scores[last]
  const recent = scores.slice(-6).map(score => score ?? '—').join(', ')
  return <>
    <svg className="sparkline" viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true">
      {lineSegments(scores, x, y).map(points => <polyline key={points} points={points} />)}
      {/* A zero-length round-capped line stays a circle when the viewBox stretches. */}
      {scores.map((score, index) => score !== null && (index === last || (scores[index - 1] ?? scores[index + 1] ?? null) === null) &&
        <line key={index} className="sparkline-dot" x1={x(index)} x2={x(index)} y1={y(score)} y2={y(score)} />)}
      {latest === null && <line className="sparkline-gap" x1="192" x2="196" y1="20" y2="20" />}
    </svg>
    <span className="muted">{scores.length > 6 ? `Latest 6: ${recent}` : recent}</span>
  </>
}
