import type { Summary } from './types'

export function facilityTitle(facility: Summary) {
  return facility.placeName || facility.name || 'Unnamed facility'
}

export function facilityLabel(facility: Summary) {
  return `${facilityTitle(facility)} · ${facility.address?.trim() || `Address unavailable (${facility.id})`}`
}

export function officialName(facility: Summary) {
  return facility.placeName && facility.name && facility.placeName.toLowerCase() !== facility.name.toLowerCase() ? facility.name : null
}
