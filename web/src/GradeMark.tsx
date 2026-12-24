import type { Grade, ScoreStatus } from './types'
import { describeGrade, letterGrade } from './format'

// A mark loses corners as the grade drops, so a grade never depends on color.
export const gradeMarkPaths: Record<Grade, string> = {
  A: 'M2 2H38V38H2Z',
  B: 'M2 2H27L38 13V38H2Z',
  C: 'M2 2H27L38 13V38H13L2 27Z',
  U: 'M12.5 2H27.5L38 12.5V27.5L27.5 38H12.5L2 27.5V12.5Z',
}

/** `decorative` hides the mark when the text beside it already states the grade. */
export function GradeMark({ grade: source, status, size = 36, decorative = false }: {
  grade: string | null
  status?: ScoreStatus
  size?: number
  decorative?: boolean
}) {
  const grade = letterGrade(source)
  const label = grade ? describeGrade(grade) : status === 'not_scored' ? 'Not scored' : describeGrade(null)
  return <svg className="grade-mark" data-grade={grade ?? 'none'} width={size} height={size} viewBox="0 0 40 40"
    {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })} focusable="false">
    {grade ? <>
      <path d={gradeMarkPaths[grade]} />
      <text x="20" y="21" textAnchor="middle" dominantBaseline="central">{grade}</text>
    </> : <>
      <path d={gradeMarkPaths.A} strokeDasharray={status === 'not_scored' ? '5 3' : undefined} />
      <path d="M13 20H27" />
    </>}
  </svg>
}
