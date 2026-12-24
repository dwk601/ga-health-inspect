import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAgent } from '@ui-sdk/react/agent'
import { expect, onTestFinished, test, vi } from 'vitest'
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

test('the list and map follow the newest version, and Back undoes one step at a time', async () => {
  let version = 'v1'
  let releasePoints = () => {}
  let holdPoints = false
  let locate = () => {}
  const lowered = { ...alder, lastInspectionScore: 63, lastInspectionGrade: 'U' as const }
  const raised = { ...alder, lastInspectionScore: 76, lastInspectionGrade: 'C' as const }
  const listings: Record<string, Facility> = { v1: alder, v2: lowered, v3: raised, v4: raised }
  let detailDown = false
  let live: Facility = lowered
  history.replaceState(null, '', '/')
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { geolocation: {
    getCurrentPosition: (found: PositionCallback) => { locate = () => found({ coords: { longitude: -84, latitude: 33, accuracy: 10 } } as GeolocationPosition) },
  } }))
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    const generatedAt = version === 'v1' ? '2026-05-02T00:00:00Z' : '2026-05-02T01:00:00Z'
    if (path === '/api/inspect/browse') {
      const { filters, offset } = JSON.parse(String(init?.body)) as BrowseRequest
      if (offset) return new Promise<Response>(() => {})
      const listed = listings[version]
      return Response.json({ ...results(filters.grade ? [listed] : [listed, birch]), version, generatedAt, total: 41, nextOffset: 40 })
    }
    if (path === '/api/inspect/points') {
      const body = { generation: 'g1', version, points: [], permitChoices: [] }
      if (holdPoints) await new Promise<void>(resolve => { releasePoints = resolve })
      return Response.json(body, { headers: { 'X-Inspection-Generated-At': generatedAt } })
    }
    const id = path.split('/').pop()
    if (path.startsWith('/api/inspect/facilities/') && detailDown) return new Response(null, { status: 503 })
    if (path.startsWith('/api/inspect/facilities/')) return Response.json({ facility: id === 'alder' ? live : birch, inspections: [], community: { ratingAverage: null, ratingCount: 0 } })
    return Response.json({ page: 1, perPage: 500, totalPages: 1, totalItems: 0, items: [] })
  }))
  const visitor = userEvent.setup()
  render(<App />)
  const gradeA = await screen.findByRole('button', { name: /^Grade A, / })
  const row = (name: RegExp) => screen.findByRole('button', { name })

  await visitor.click(await screen.findByRole('button', { name: /^Show \d+ more$/ }))
  await visitor.click(gradeA)
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Birch Diner/ })).toBeNull())
  await visitor.click(gradeA)
  await row(/^Birch Diner/)
  expect(screen.queryByRole('button', { name: 'Loading…' })).toBeNull()

  version = 'v2'
  holdPoints = true
  await visitor.click(await row(/^Alder Cafe, Grade A/))
  await screen.findByText(/show different records/)
  await act(async () => releasePoints())
  const alderRow = await row(/^Alder Cafe, Grade U, score 63/i)
  await waitFor(() => expect(screen.queryByText(/show different records/)).toBeNull())

  version = 'v3'
  live = raised
  await visitor.click(gradeA)
  expect(await screen.findByText(/Updating the map/)).toBeTruthy()
  await act(async () => releasePoints())
  await waitFor(() => expect(screen.queryByText(/Updating the map/)).toBeNull())
  const openPlace = within(screen.getByRole('complementary', { name: 'Place detail' }))
  await openPlace.findByText(/^Grade C, score 76$/i)

  version = 'v4'
  detailDown = true
  await visitor.click(gradeA)
  await openPlace.findByText(/could not be refreshed/)
  expect(openPlace.getByText(/^Grade C, score 76$/i)).toBeTruthy()
  await act(async () => releasePoints())
  detailDown = false
  await visitor.click(openPlace.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(openPlace.queryByText(/could not be refreshed/)).toBeNull())

  await visitor.click(await row(/^Birch Diner/))
  await screen.findByRole('heading', { name: 'Birch Diner' })
  live = lowered
  detailDown = true
  history.back()
  await screen.findByRole('heading', { name: 'Place unavailable' })
  detailDown = false
  await visitor.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByRole('heading', { name: 'Alder Cafe' })
  await screen.findByText(/show different records/)
  live = raised
  await visitor.click(screen.getByRole('button', { name: 'Refresh both' }))
  await waitFor(() => expect(screen.queryByText(/show different records/)).toBeNull())
  await visitor.click(screen.getByRole('button', { name: 'Near me' }))
  history.back()
  await waitFor(() => expect(document.activeElement).toBe(alderRow))
  await act(async () => locate())
  expect(screen.queryByText(/^Within \d+ miles/)).toBeNull()
})

test('rows from Show more join only the version they were asked for', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  onTestFinished(() => { vi.useRealTimers() })
  history.replaceState(null, '', '/')
  let version = 'v1'
  const firstPages: Record<string, Partial<BrowseResponse>> = {
    v1: { facilities: [alder], total: 82, stale: true },
    v2: { facilities: [{ ...alder, lastInspectionScore: 63, lastInspectionGrade: 'U' }], total: 85 },
  }
  const release: Record<string, () => Promise<void>> = {}
  let firstPageAnswers = 0
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/inspect/browse') {
      const { offset, version: asked } = JSON.parse(String(init?.body)) as BrowseRequest
      if (!offset) {
        firstPageAnswers++
        return Response.json({ ...results([]), ...firstPages[version], version, nextOffset: 40 })
      }
      const page = `${asked} ${offset}`
      await new Promise<void>(resolve => { release[page] = () => act(async () => { resolve(); await vi.advanceTimersByTimeAsync(0) }) })
      return Response.json({ ...results([place(page, `Row ${page}`)]), version: asked!, total: firstPages[asked!].total, stale: true, offset, nextOffset: offset === 40 ? 80 : null })
    }
    if (path === '/api/inspect/points') return Response.json({ generation: 'g1', version, points: [], permitChoices: [] })
    return Response.json({ page: 1, perPage: 500, totalPages: 1, totalItems: 0, items: [] })
  }))
  const visitor = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const showMore = () => screen.queryByRole<HTMLButtonElement>('button', { name: /^Show \d+ more$/ })
  const followUp = () => act(() => vi.advanceTimersByTimeAsync(5000))
  render(<App />)
  await screen.findByRole('button', { name: /^Alder Cafe, Grade A, score 92/i })

  await visitor.click(showMore()!)
  version = 'v2'
  await followUp()
  const usableAtOnce = showMore()?.disabled === false
  await release['v1 40']()
  expect(screen.queryByRole('button', { name: /^Alder Cafe, Grade A, score 92/i })).toBeNull()
  expect(screen.getByRole('button', { name: /^Alder Cafe, Grade U, score 63/i })).toBeTruthy()
  expect(screen.getByText('85 places')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Row v1/ })).toBeNull()
  expect(usableAtOnce).toBe(true)

  await visitor.click(showMore()!)
  await release['v2 40']()
  await visitor.click(showMore()!)
  const answersBefore = firstPageAnswers
  await followUp()
  expect(firstPageAnswers).toBe(answersBefore + 1)
  await release['v2 80']()
  for (const name of [/^Alder Cafe/, /^Row v2 40/, /^Row v2 80/]) expect(screen.getAllByRole('button', { name })).toHaveLength(1)
  expect(screen.queryByText(/^Showing records from/)).toBeNull()
})

test('Escape closes the open place on a phone, wherever focus is', async () => {
  history.replaceState(null, '', '/facilities/alder')
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async input => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/inspect/browse') return Response.json(responses['|||'])
    if (path === '/api/inspect/points') return Response.json({ generation: 'g1', version: 'v1', points: [], permitChoices: [] })
    return Response.json({ facility: alder, inspections: [], community: { ratingAverage: null, ratingCount: 0 } })
  }))
  const visitor = userEvent.setup()
  render(<App />)
  await screen.findByRole('heading', { name: 'Alder Cafe' })
  document.getElementById('account')!.focus()
  await visitor.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Alder Cafe' })).toBeNull())
  expect(location.pathname).toBe('/')
})
