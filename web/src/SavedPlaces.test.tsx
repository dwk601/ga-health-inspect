import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { lookupFacilities } from './api'
import App from './App'
import type { BrowseResponse, Detail } from './types'

const names = ['Alder Cafe', 'Birch Diner', 'Cedar Grill', 'Dogwood Deli']

function record(placeName: string): Detail {
  return {
    facility: { id: placeName, name: null, placeName, address: null, city: 'Macon', county: 'Bibb', type: 'food', permitType: 'Food Service', lastInspectionDate: '2026-05-01', lastInspectionScore: 92, lastInspectionGrade: 'A', scoreStatus: 'scored', latestInspectionId: null, phone: null, permitNumber: null, googlePlaces: null },
    inspections: [],
    community: { ratingAverage: null, ratingCount: 0 },
  }
}

const directory: BrowseResponse = {
  version: 'v1', generation: 'g1', generatedAt: '2026-05-02T00:00:00Z', asOf: '2026-05-02', stale: false,
  total: 4, mappedTotal: 0, unfilteredTotal: 4, hiddenByFilters: 0, offset: 0, limit: 40, nextOffset: null,
  facilities: names.map(name => record(name).facility), facets: { grades: { A: 4, B: 0, C: 0, U: 0 }, counties: ['Bibb'], permits: ['Food Service'] },
  suggestions: { cities: [], counties: [], places: [] }, mapMask: '',
}

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/inspect/browse') return Response.json(directory)
    if (path === '/api/inspect/points') return Response.json({ generation: 'g1', version: 'v1', points: [], permitChoices: [] })
    if (path === '/api/inspect/facilities/lookup') {
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] }
      return Response.json({ facilities: ids.map(id => record(id).facility) })
    }
    if (path.startsWith('/api/inspect/facilities/')) return Response.json(record(decodeURIComponent(path.split('/').pop()!)))
    return Response.json({ page: 1, perPage: 500, totalPages: 1, totalItems: 0, items: [] })
  }))
})

const savedPanel = () => within(document.getElementById('tray')!)

test('saved places keep notes on this device, compare at most three and share only ids', async () => {
  const visitor = userEvent.setup()

  const view = render(<App />)
  for (const name of names) await visitor.click(await screen.findByRole('button', { name: `Save ${name}` }))
  await visitor.click(screen.getByRole('button', { name: 'Saved places, 4' }))
  await visitor.selectOptions(await screen.findByRole('combobox', { name: 'Status for Birch Diner' }), 'Avoid')
  await visitor.type(screen.getByRole('textbox', { name: 'Note for Birch Diner' }), 'Secret note')
  view.unmount()

  render(<App />)
  for (const name of names.slice(0, 3)) await visitor.click(await screen.findByRole('checkbox', { name: `Compare ${name}` }))
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Compare Dogwood Deli' }).disabled).toBe(true)

  await visitor.click(savedPanel().getByRole('button', { name: 'Compare 3' }))
  await screen.findByRole('button', { name: 'Cedar Grill' })
  await visitor.click(screen.getByRole('button', { name: 'Copy comparison link' }))
  const link = new URL(await navigator.clipboard.readText())
  expect([...link.searchParams]).toEqual([['compare', names.slice(0, 3).join(',')]])

  await visitor.click(screen.getByRole('button', { name: 'Back to saved' }))
  await visitor.click(await screen.findByRole('button', { name: 'Remove Birch Diner' }))
  expect(screen.queryByRole('textbox', { name: 'Note for Birch Diner' })).toBeNull()
  await visitor.click(screen.getByRole('button', { name: 'Undo' }))

  const restored = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Note for Birch Diner' })
  expect(restored.value).toBe('Secret note')
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Status for Birch Diner' }).value).toBe('Avoid')
  const [, , secondRow] = savedPanel().getAllByRole('row')
  await waitFor(() => expect(within(secondRow).getByRole('button', { name: /Birch Diner\s*92/ })).toBeTruthy())
})

test('a shared comparison never changes the places the visitor ticked', async () => {
  const [alder, birch, cedar, dogwood] = names
  localStorage.setItem('gai.saved', JSON.stringify(names.map(id => ({ id, status: 'Regular', note: '', cmp: id === cedar || id === dogwood }))))
  const ticked = () => (JSON.parse(localStorage.getItem('gai.saved')!) as { id: string; cmp: boolean }[]).filter(entry => entry.cmp).map(entry => entry.id)
  history.replaceState(null, '', `/?compare=${encodeURIComponent(`${alder},${birch},${cedar}`)}`)
  const visitor = userEvent.setup()
  render(<App />)

  await visitor.click(await screen.findByRole('button', { name: /^Remove Cedar Grill .* from comparison$/ }))
  await screen.findByRole('heading', { name: 'Comparing 2 places' })
  expect(ticked()).toEqual([cedar, dogwood])

  await visitor.click(screen.getByRole('button', { name: 'Close comparison' }))
  const compareDogwood = await screen.findByRole('button', { name: /^Compare Dogwood Deli/ })
  expect(compareDogwood.getAttribute('aria-pressed')).toBe('true')
  await visitor.click(compareDogwood)
  expect(ticked()).toEqual([cedar])

  history.back()
  await screen.findByRole('heading', { name: 'Comparing 2 places' })
  expect(ticked()).toEqual([cedar])
})

test('an edit after Back saves the comparison on screen, and a reload keeps unsaved places in it', async () => {
  const [alder, birch, cedar, dogwood] = names
  localStorage.setItem('gai.saved', JSON.stringify(names.map(id => ({ id, status: 'Regular', note: '', cmp: id === alder || id === birch }))))
  const ticked = () => (JSON.parse(localStorage.getItem('gai.saved')!) as { id: string; cmp: boolean }[]).filter(entry => entry.cmp).map(entry => entry.id)
  const compare = (name: string) => screen.findByRole('button', { name: new RegExp(`^Compare ${name}`) })
  const visitor = userEvent.setup()
  const view = render(<App />)

  await visitor.click(await screen.findByRole('button', { name: 'Saved places, 4' }))
  await visitor.click(savedPanel().getByRole('button', { name: 'Compare 2' }))
  await visitor.click(await screen.findByRole('button', { name: 'Close comparison' }))
  await visitor.click(await compare(cedar))
  history.back()
  await screen.findByRole('heading', { name: 'Comparing 2 places' })
  expect(ticked()).toEqual([alder, birch, cedar])

  await visitor.click(await compare(dogwood))
  expect(ticked()).toEqual([alder, birch, dogwood])
  await visitor.click(screen.getByRole('button', { name: 'Close comparison' }))
  expect((await compare(dogwood)).getAttribute('aria-pressed')).toBe('true')

  view.unmount()
  localStorage.clear()
  history.replaceState(null, '', '/')
  const unsaved = render(<App />)
  for (const name of names.slice(0, 3)) await visitor.click(await compare(name))
  await visitor.click(document.getElementById('compare-open')!)
  await screen.findByRole('heading', { name: 'Comparing 3 places' })
  unsaved.unmount()
  render(<App />)
  await visitor.click(await screen.findByRole('button', { name: 'Back to saved' }))
  for (const name of names.slice(0, 3)) expect((await screen.findByRole<HTMLInputElement>('checkbox', { name: `Compare ${name}` })).checked).toBe(true)
  await visitor.click(savedPanel().getByRole('button', { name: `Save ${alder}` }))
  expect(ticked()).toEqual([alder])
})

test('a browser that blocks storage still opens and saves for the visit', async () => {
  vi.stubGlobal('localStorage', undefined)
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('Denied', 'SecurityError') })
  vi.resetModules()
  const { default: BlockedApp } = await import('./App')
  render(<BlockedApp />)
  await userEvent.click(await screen.findByRole('button', { name: 'Save Alder Cafe' }))
  expect(await screen.findByText('Saved for this visit only')).toBeTruthy()
})

test('a long saved list loads in full, a few requests at a time', async () => {
  const load = fetch
  let open = 0
  let most = 0
  vi.stubGlobal('fetch', async (...request: Parameters<typeof fetch>) => {
    most = Math.max(most, ++open)
    await Promise.resolve()
    return load(...request).finally(() => { open-- })
  })
  const ids = Array.from({ length: 2001 }, (_, index) => `place-${index}`)
  const facilities = await lookupFacilities(ids, new AbortController().signal)
  expect(facilities.map(facility => facility.id)).toEqual(ids)
  expect(most).toBeLessThanOrEqual(4)
})
