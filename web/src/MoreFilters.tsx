import { useEffect, useRef, useState } from 'react'
import { AIUsageControl, useAI } from './AIUsage'
import { aiUserId } from './api'
import { FilterSelect } from './FilterSelect'
import { parseScore } from './filterParams'
import type { BrowseFilters, SearchIntent } from './types'

const ANY = 'any'

function NaturalLanguageSearch({ onIntent, cancelKey }: { onIntent: (intent: SearchIntent) => void; cancelKey: string }) {
  const ai = useAI()
  const [text, setText] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const currentKey = useRef(cancelKey); currentKey.current = cancelKey
  useEffect(() => { controller.current?.abort(); setBusy(false) }, [cancelKey])
  useEffect(() => () => controller.current?.abort(), [])
  function cancel() { controller.current?.abort(); setBusy(false) }
  async function interpret() {
    if (!ai.allowed) return
    cancel()
    const next = new AbortController(); controller.current = next
    const key = currentKey.current
    const stale = () => next.signal.aborted || currentKey.current !== key || aiUserId() !== ai.userId
    setBusy(true); setMessage('')
    try {
      const intent = await ai.request<SearchIntent>('search', { text }, next.signal)
      if (stale()) return
      if (intent.clarification) setMessage(intent.clarification)
      else { onIntent(intent); setMessage('Filters applied. Review and edit them below.') }
    } catch (failure) { if (!stale()) setMessage((failure as Error).message) }
    finally { if (!next.signal.aborted) setBusy(false) }
  }
  return <>
    <AIUsageControl />
    {ai.userId && <form aria-label="Natural-language search" onSubmit={event => { event.preventDefault(); void interpret() }}>
      <label htmlFor="ai-search">Describe your search</label>
      <p id="ai-search-help" className="muted">AI processes this text with the configured provider. Do not include personal information. Use names, addresses, permit types or numeric score ranges. Nearby search asks for location separately; coordinates are not sent to AI.</p>
      <textarea id="ai-search" name="text" required maxLength={1000} value={text} aria-describedby="ai-search-help" onChange={event => { cancel(); setText(event.target.value); setMessage('') }} placeholder="Restaurants on Peachtree with a score of at least 90" />
      <div className="form-actions"><button type="submit" className="button" disabled={busy || !ai.allowed}>{busy ? 'Reading search…' : 'Create filters with AI'}</button>{busy && <button type="button" className="button" onClick={cancel}>Cancel</button>}</div>
    </form>}
    <p role="status">{message}</p>
  </>
}

function draftOf({ name = '', address = '', permit = '', minScore, maxScore }: BrowseFilters, radius: number) {
  return { name, address, permit, minScore: String(minScore ?? ''), maxScore: String(maxScore ?? ''), radius: String(radius) }
}

export function MoreFilters({ filters, permits, radius, nearby, onApply, onIntent, cancelKey }: {
  filters: BrowseFilters
  permits: string[]
  radius: number
  nearby: boolean
  onApply: (filters: BrowseFilters, radius: number) => void
  onIntent: (intent: SearchIntent) => void
  cancelKey: string
}) {
  const ai = useAI()
  const applied = draftOf(filters, radius)
  const appliedKey = JSON.stringify(applied)
  const [draft, setDraft] = useState(applied)
  const [edits, setEdits] = useState(0)
  useEffect(() => { setDraft(JSON.parse(appliedKey) as typeof applied) }, [appliedKey])
  const change = (field: keyof typeof draft, value: string) => {
    setEdits(count => count + 1)
    setDraft(current => ({ ...current, [field]: value }))
  }
  const choices = [...new Set([...(draft.permit ? [draft.permit] : []), ...permits])]
  function apply() {
    onApply({
      ...filters,
      name: draft.name.trim() || undefined,
      address: draft.address.trim() || undefined,
      permit: draft.permit || undefined,
      minScore: parseScore(draft.minScore),
      maxScore: parseScore(draft.maxScore),
    }, Number(draft.radius) || radius)
  }
  return <div className="more-filters">
    <NaturalLanguageSearch key={ai.userId} onIntent={onIntent} cancelKey={JSON.stringify([cancelKey, edits])} />
    <form aria-label="More filters" onSubmit={event => { event.preventDefault(); apply() }}>
      <label htmlFor="filter-name">Name contains</label>
      <input id="filter-name" maxLength={200} value={draft.name} onChange={event => change('name', event.target.value)} />
      <label htmlFor="filter-address">Address contains</label>
      <input id="filter-address" maxLength={200} value={draft.address} onChange={event => change('address', event.target.value)} />
      <div className="score-range">
        <label>Minimum score<input type="number" step="any" min={-10000} max={10000} value={draft.minScore} onChange={event => change('minScore', event.target.value)} /></label>
        <label>Maximum score<input type="number" step="any" min={draft.minScore || -10000} max={10000} value={draft.maxScore} onChange={event => change('maxScore', event.target.value)} /></label>
      </div>
      <span aria-hidden>Permit type</span>
      <FilterSelect label="Permit type" value={draft.permit || ANY}
        choices={[{ value: ANY, label: 'All permit types' }, ...choices.map(permit => ({ value: permit, label: permit }))]}
        onChange={value => change('permit', value === ANY ? '' : value)} />
      {nearby && <><label htmlFor="near-radius">Nearby radius (miles)</label><input id="near-radius" type="number" min={1} max={100} step="any" required value={draft.radius} onChange={event => change('radius', event.target.value)} /></>}
      <p className="muted">Scores are source values, not visitor ratings. Different permit types may use different scales.</p>
      <div className="form-actions"><button type="submit" className="button">Apply filters</button></div>
    </form>
  </div>
}
