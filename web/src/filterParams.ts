import type { BrowseFilters, Grade, PlaceType, SinceDays, SortOrder } from './types'

export const GRADES: Grade[] = ['A', 'B', 'C', 'U']
export const SINCE_OPTIONS: Record<SinceDays, string> = { 30: '30 days', 90: '90 days', 180: '6 months', 365: '12 months' }
const PLACE_TYPES: PlaceType[] = ['food', 'pools', 'lodging', 'body-art', 'school']
const SORTS: SortOrder[] = ['recent', 'score-desc', 'score-asc', 'name', 'match', 'distance', 'area']
const TEXT_KEYS = ['q', 'name', 'address', 'permit', 'city', 'county'] as const
const KEYS = [...TEXT_KEYS, 'type', 'grade', 'since', 'minScore', 'maxScore', 'sort'] as const
const TEXT_LIMIT = 200
const SCORE_LIMIT = 10000

export function parseScore(value: string | null) {
  const score = value?.trim() ? Number(value) : NaN
  return Number.isFinite(score) && Math.abs(score) <= SCORE_LIMIT ? score : undefined
}

export function filtersFromSearch(search: string): BrowseFilters {
  const params = new URLSearchParams(search)
  const filters: BrowseFilters = {}
  for (const key of TEXT_KEYS) {
    const value = params.get(key)?.slice(0, TEXT_LIMIT).replaceAll('\u0000', '')
    if (value?.trim()) filters[key] = value
  }
  const type = PLACE_TYPES.find(item => item === params.get('type'))
  const grade = GRADES.filter(item => params.get('grade')?.includes(item))
  const since = Number(params.get('since'))
  const minScore = parseScore(params.get('minScore'))
  const maxScore = parseScore(params.get('maxScore'))
  const sort = SORTS.find(item => item === params.get('sort'))
  if (type) filters.type = type
  if (grade.length) filters.grade = grade
  if (since in SINCE_OPTIONS) filters.since = since as SinceDays
  if (minScore !== undefined) filters.minScore = minScore
  if (maxScore !== undefined) filters.maxScore = maxScore
  if (sort) filters.sort = sort
  return filters
}

export function writeFilters(params: URLSearchParams, filters: BrowseFilters) {
  for (const key of KEYS) {
    const value = filters[key]
    const text = Array.isArray(value) ? GRADES.filter(grade => value.includes(grade)).join('') : String(value ?? '')
    // Re-added so the address always lists filters in one order.
    params.delete(key)
    if (text.trim()) params.set(key, text)
  }
}
