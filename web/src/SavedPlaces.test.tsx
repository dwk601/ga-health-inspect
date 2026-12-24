import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { Toast, ToastAction, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { AIUsageProvider } from './AIUsage'
import { FacilityCompare } from './FacilityCompare'
import { FacilityDetail } from './FacilityDetail'
import { SavedPlaces } from './SavedPlaces'
import type { Detail } from './types'
import { useSaved } from './useSaved'

const names = ['Alder Cafe', 'Birch Diner', 'Cedar Grill', 'Dogwood Deli']

function record(placeName: string): Detail {
  return {
    facility: { id: placeName, name: null, placeName, address: null, city: 'Macon', county: 'Bibb', type: 'food', permitType: 'Food Service', lastInspectionDate: '2026-05-01', lastInspectionScore: 92, lastInspectionGrade: 'A', scoreStatus: 'scored', latestInspectionId: null, phone: null, permitNumber: null, googlePlaces: null },
    inspections: [],
    community: { ratingAverage: null, ratingCount: 0 },
  }
}

/** The parts App provides around the panels: which one is open and which places are compared. */
function Panels({ place }: { place?: string }) {
  const saved = useSaved(() => {})
  const [ids, setIds] = useState<string[]>([])
  const [comparing, setComparing] = useState(false)
  const comparison = {
    ids,
    toggle: (id: string) => setIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]),
    clear: () => setIds([]),
  }
  const nothing = () => {}
  return <AIUsageProvider userId="" onSignIn={nothing}>
    {place ? <FacilityDetail id={place} detail={record(place)} error="" missing={false} reload={nothing} onClose={nothing} user={null} onSignIn={nothing} mapped={false} coordinates={null} origin={null} retryMap={null} saved={saved} comparison={comparison} onHelp={nothing} />
      : comparing ? <FacilityCompare saved={saved} comparison={comparison} onOpen={nothing} onBack={() => setComparing(false)} onClose={nothing} />
        : <SavedPlaces saved={saved} comparison={comparison} onOpen={nothing} onCompare={() => setComparing(true)} onClose={nothing} />}
    <ToastRegion>{() => <Toast><ToastTitle /><ToastAction /></Toast>}</ToastRegion>
  </AIUsageProvider>
}

test('saved places keep notes on this device, compare at most three and share only ids', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/inspect/facilities/lookup') {
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] }
      return Response.json({ facilities: ids.map(id => record(id).facility) })
    }
    if (path.startsWith('/api/inspect/facilities/')) return Response.json(record(decodeURIComponent(path.split('/').pop()!)))
    return Response.json({ page: 1, perPage: 500, totalPages: 1, totalItems: 0, items: [] })
  }))
  const visitor = userEvent.setup()

  const view = render(<Panels place={names[0]} />)
  for (const name of names) {
    view.rerender(<Panels place={name} />)
    await visitor.click(screen.getByRole('button', { name: 'Save' }))
  }
  view.rerender(<Panels />)
  await visitor.selectOptions(await screen.findByRole('combobox', { name: 'Status for Birch Diner' }), 'Avoid')
  await visitor.type(screen.getByRole('textbox', { name: 'Note for Birch Diner' }), 'Secret note')
  view.unmount()

  render(<Panels />)
  for (const name of names.slice(0, 3)) await visitor.click(await screen.findByRole('checkbox', { name: `Compare ${name}` }))
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Compare Dogwood Deli' }).disabled).toBe(true)

  await visitor.click(screen.getByRole('button', { name: 'Compare 3' }))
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
  const [, , secondRow] = within(screen.getByRole('table')).getAllByRole('row')
  await waitFor(() => expect(within(secondRow).getByRole('button', { name: /Birch Diner\s*92/ })).toBeTruthy())
})
