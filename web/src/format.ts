import type { Grade, PlaceType, ScoreStatus } from './types'

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

export function formatDate(value: string | null) {
  if (!value) return null
  const [year, month, day] = value.split('-').map(Number)
  return dateFormat.format(new Date(Date.UTC(year, month - 1, day)))
}

const timeFormat = new Intl.DateTimeFormat('en-US', { timeStyle: 'short', timeZone: 'UTC' })

export function formatTime(value: string | null) {
  const match = value?.match(/^(\d{1,2}):(\d{2})/)
  if (!match) return null
  return timeFormat.format(new Date(Date.UTC(1970, 0, 1, Number(match[1]), Number(match[2]))))
}

/** The visible score. Only a scored value is ever shown as a number. */
export function formatScore(score: number | null, status: ScoreStatus) {
  if (status === 'not_scored') return 'Not scored'
  return status === 'scored' && score !== null ? String(score) : '—'
}

export function describeScore(score: number | null, status: ScoreStatus) {
  if (status === 'not_scored') return 'Not scored'
  return status === 'scored' && score !== null ? `Score ${score}` : 'Score unavailable'
}

/** Only these four source values are grades; anything else gets the neutral mark. */
export function letterGrade(value: string | null): Grade | null {
  return value === 'A' || value === 'B' || value === 'C' || value === 'U' ? value : null
}

export function describeGrade(value: string | null) {
  const grade = letterGrade(value)
  return grade ? `Grade ${grade}` : 'No grade'
}

export const placeTypeLabels: Record<PlaceType, string> = {
  food: 'Food',
  pools: 'Pools',
  lodging: 'Lodging',
  'body-art': 'Body art',
  school: 'School',
}

export function countyLabel(county: string) {
  return `${county} County`
}

export function formatDistance(miles: number) {
  return `${miles < 0.1 ? '<0.1' : miles.toFixed(1)} mi`
}
