import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAgent } from '@ui-sdk/react/agent'
import { expect, test, vi } from 'vitest'
import App from './App'
import type { BrowseRequest, BrowseResponse, Facility } from './types'

function place(id: string, placeName: string): Facility {
  return { id, placeName, name: null, address: '1 Test Street', city: 'Macon', county: 'Bibb', type: 'food', permitType: 'Food Service', lastInspectionDate: '2026-05-01', lastInspectionScore: 92, lastInspectionGrade: 'A', scoreStatus: 'scored', latestInspectionId: null, phone: null, permitNumber: null, googlePlaces: null }
}

function results(facilities: Facility[], suggestions: Partial<BrowseResponse['suggestions']> = {}): BrowseResponse {
  return {
    version: 'v1', generation: 'g1', generatedAt: '2026-05-02T00:00:00Z', asOf: '2026-05-02', stale: false,
    total: facilities.length, mappedTotal: 0, unfilteredTotal: facilities.length, hiddenByFilters: 0, offset: 0, limit: 40, nextOffset: null,
    facilities, facets: { grades: { A: facilities.length, B: 0, C: 0, U: 0 }, counties: ['Bibb', 'Chatham'], permits: ['Food Service'] },
    suggestions: { cities: [], counties: [], places: [], ...suggestions }, mapMask: '',
  }
}

const alder = place('alder', 'Alder Cafe')
const birch = place('birch', 'Birch Diner')
// One fixed response per search the flow makes, keyed by q, county, grade and date.
const responses: Record<string, BrowseResponse> = {
  '|||': results([alder, birch]),
  '||A|': results([place('late', 'Late Lunch Counter')]),
  '||A|90': results([alder]),
  'bibb||A|90': results([alder], { counties: [{ name: 'Bibb', count: 1 }] }),
  '|Bibb|A|90': results([alder]),
}

test('filters, a suggested county, a place and their removal stay in step with the URL', async () => {
  let releaseLate = () => {}
  const searches: string[] = []
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/inspect/browse') {
      const { filters } = JSON.parse(String(init?.body)) as BrowseRequest
      const search = [filters.q, filters.county, filters.grade?.join(''), filters.since].join('|')
      searches.push(search)
      if (search === '||A|') await new Promise<void>(resolve => { releaseLate = resolve })
      return Response.json(responses[search])
    }
    if (path === '/api/inspect/points') return Response.json({ generation: 'g1', version: 'v1', points: [], permitChoices: [] })
    if (path === '/api/inspect/facilities/alder') return Response.json({ facility: alder, inspections: [], community: { ratingAverage: null, ratingCount: 0 } })
    return Response.json({ page: 1, perPage: 500, totalPages: 1, totalItems: 0, items: [] })
  }))
  const agent = createAgent()
  const visitor = userEvent.setup()
  const address = () => decodeURIComponent(location.pathname + location.search)
  const entries = history.length
  render(<App />)
  await screen.findByRole('button', { name: /^Birch Diner/ })

  const graded = await act(() => agent.act({ steps: [{ ref: 'Grade A, 2 places', action: 'toggle' }] }))
  expect(graded.ok, graded.error?.message).toBe(true)
  await waitFor(() => expect(searches).toContain('||A|'))
  const dated = await act(() => agent.act({ steps: [{ ref: 'Last inspected', action: 'setValue', args: ['90 days'] }] }))
  expect(dated.ok, dated.error?.message).toBe(true)
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Birch Diner/ })).toBeNull())
  await act(async () => releaseLate())
  expect(screen.queryByRole('button', { name: /^Late Lunch Counter/ })).toBeNull()

  await visitor.type(screen.getByRole('combobox', { name: /Search by name/ }), 'bibb')
  await visitor.click(await screen.findByRole('option', { name: /Bibb County/ }))
  await waitFor(() => expect(address()).toBe('/?county=Bibb&grade=A&since=90'))
  expect(history.length).toBe(entries)

  const row = await screen.findByRole('button', { name: /^Alder Cafe/ })
  await visitor.click(row)
  await screen.findByRole('heading', { name: 'Alder Cafe' })
  expect(address()).toBe('/facilities/alder?county=Bibb&grade=A&since=90')
  expect(history.length).toBe(entries + 1)
  await visitor.click(screen.getByRole('button', { name: 'Close detail' }))
  await waitFor(() => expect(document.activeElement).toBe(row))

  for (const chip of ['Grade A', 'Bibb County', 'Past 90 days']) await visitor.click(screen.getByRole('button', { name: `Remove filter ${chip}` }))
  expect(await screen.findByRole('button', { name: /^Birch Diner/ })).toBeTruthy()
  expect(address()).toBe('/')
})
