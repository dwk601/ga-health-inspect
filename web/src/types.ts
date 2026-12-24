import type { RecordModel } from 'pocketbase'
import type { LocationFix } from './geolocation'
import type { SavedStore } from './useSaved'

export type Grade = 'A' | 'B' | 'C' | 'U'
export type PlaceType = 'food' | 'pools' | 'lodging' | 'body-art' | 'school'
export type ScoreStatus = 'scored' | 'not_scored' | 'unavailable'
export type Coordinates = [number, number] // longitude, latitude

export type Summary = {
  id: string
  name: string | null
  placeName: string | null
  address: string | null
  city: string | null
  county: string | null
  type: PlaceType | null
  permitType: string | null
  lastInspectionDate: string | null
  lastInspectionScore: number | null
  lastInspectionGrade: Grade | null
  scoreStatus: ScoreStatus
  latestInspectionId: string | null
  coordinates?: Coordinates
  distanceMiles?: number
}

export type Facility = Summary & {
  phone: string | null
  permitNumber: string | null
  googlePlaces: string | null
}

export type Point = {
  id: string
  permitType: string | null
  coordinates: Coordinates
  lastInspectionGrade: Grade | null
  lastInspectionScore: number | null
  scoreStatus: ScoreStatus
}

export type SortOrder = 'recent' | 'score-desc' | 'score-asc' | 'name' | 'match' | 'distance' | 'area'
export type SinceDays = 30 | 90 | 180 | 365
export type BrowseFilters = {
  q?: string
  name?: string
  address?: string
  permit?: string
  city?: string
  county?: string
  type?: PlaceType
  grade?: Grade[]
  since?: SinceDays
  minScore?: number | null
  maxScore?: number | null
  sort?: SortOrder
}
export type BrowseScope =
  | { kind: 'state' }
  | { kind: 'nearby'; coordinates: Coordinates; radius: number }
  | { kind: 'area'; bounds: [Coordinates, Coordinates] }
export type BrowseRequest = {
  filters: BrowseFilters
  scope?: BrowseScope
  offset?: number
  limit?: number
  version?: string
  asOf?: string
}
export type PlaceCount = { name: string; count: number }
export type BrowseResponse = {
  version: string
  generation: string
  generatedAt: string
  asOf: string
  stale: boolean
  total: number
  mappedTotal: number
  unfilteredTotal: number
  hiddenByFilters: number
  offset: number
  limit: number
  nextOffset: number | null
  facilities: Summary[]
  facets: {
    grades: Record<Grade, number>
    counties: string[]
    permits: string[]
  }
  suggestions: {
    cities: PlaceCount[]
    counties: PlaceCount[]
    places: Summary[]
  }
  mapMask: string
}
export type PointSnapshot = {
  generation: string
  version: string
  points: Point[]
  permitChoices: string[]
}
export type Snapshot = PointSnapshot & { generatedAt: string | null; stale: boolean }

export type SearchFilters = { name: string; address: string; minScore: string; maxScore: string; radius: string }
export type SearchIntent = { name: string; address: string; permit: string; minScore: number | null; maxScore: number | null; sort: '' | 'score-asc' | 'score-desc'; nearby: boolean; radius: number; clarification: string }
export type MapArea = { bounds: [Coordinates, Coordinates]; center: Coordinates }
export type Violation = { sourceKey: string; codeTitle: string | null; regulation: string | null; points: number | null; corrected: boolean | null; repeat: boolean | null; notes: string | null }
export type Evidence = { source: 'state' | 'gnr'; findingsStatus: 'available' | 'incomplete' | 'unavailable' | 'not_fetched' | 'failed' | 'refresh_failed' | 'pending_refresh'; findingsAttemptedAt: string | null; reportStatus: 'available' | 'refresh_failed' | 'failed' | 'not_fetched' | 'external'; reportAttemptedAt: string | null }
export type Inspection = { contentHash: string; evidence: Evidence; id: string; inspectionDate: string | null; purpose: string | null; score: number | null; scoreStatus: ScoreStatus; grade: Grade | null; timeIn: string | null; timeOut: string | null; comments: string | null; inspector: string | null; printableUrl: string | null; violations: Violation[] }
export type Detail = { facility: Facility; inspections: Inspection[]; community: { ratingAverage: number | null; ratingCount: number } }
export type AIUsage = { enabled: boolean; limit: number; used: number; remaining: number; resetsAt: string }
export type AISelection = { facilityId: string; inspectionId: string; contentHash: string }
export type AIAnswer = { original?: AIAnswer; bullets: { text: string; citations: string[] }[]; sources: { id: string; facilityId: string; inspectionId: string; label: string; url?: string }[] }
export type Contribution = { id: string; owner: string; facility_id: string; authorName: string; rating?: number; body?: string; created: string }

export type SavedStatus = 'Want to try' | 'Regular' | 'Avoid' | 'Watching'
export type SavedEntry = { id: string; status: SavedStatus; note: string; cmp: boolean }

/** At most three unique ids, shared by the saved checkboxes, the list and detail. */
export type ComparisonSelection = {
  ids: string[]
  toggle: (id: string) => void
  clear: () => void
}

/*
 * The three panels below fill a container that App sizes and scrolls, so their headers use
 * position: sticky. Each moves focus to its own heading when it mounts.
 */

/** Heading id: facility-title. */
export type FacilityDetailProps = {
  id: string
  /** Null while loading, or when `error` is set. */
  detail: Detail | null
  error: string
  /** The server no longer has this place. */
  missing: boolean
  reload: () => void
  onClose: () => void
  user: RecordModel | null
  onSignIn: () => void
  /** Undefined while the map data that answers it is loading or unavailable. */
  mapped: boolean | undefined
  coordinates: Coordinates | null | undefined
  origin: LocationFix | null
  retryMap: (() => void) | null
  saved: SavedStore
  comparison: ComparisonSelection
  onHelp: () => void
}

/**
 * Heading id: saved-title. Lists saved entries, plus compared places that are not saved.
 * Removing a compared place also takes it out of the comparison.
 */
export type SavedPlacesProps = {
  saved: SavedStore
  comparison: ComparisonSelection
  onOpen: (id: string) => void
  onCompare: () => void
  onClose: () => void
}

/** Heading id: comparison-title. Rendered with at least two compared ids. */
export type FacilityCompareProps = {
  saved: SavedStore
  comparison: ComparisonSelection
  onOpen: (id: string) => void
  onBack: () => void
  onClose: () => void
}
