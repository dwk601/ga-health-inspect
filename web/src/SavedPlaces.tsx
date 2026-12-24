import { useCallback } from 'react'
import type { SavedPlacesProps } from './types'

export function SavedPlaces({ saved, comparison, onOpen, onCompare, onClose }: SavedPlacesProps) {
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => node?.focus(), [])
  const ids = [...new Set([...saved.entries.map(entry => entry.id), ...comparison.ids])]
  return <section className="comparison" aria-labelledby="saved-title">
    <header>
      <h2 id="saved-title" tabIndex={-1} ref={focusHeading}>Saved places</h2>
      <button type="button" disabled={comparison.ids.length < 2} onClick={onCompare}>Compare {comparison.ids.length}</button>
      <button type="button" onClick={onClose}>Close</button>
    </header>
    <ul>{ids.map(id => <li key={id}>
      <label><input type="checkbox" checked={comparison.ids.includes(id)} disabled={comparison.ids.length >= 3 && !comparison.ids.includes(id)} onChange={() => comparison.toggle(id)} />Compare</label>
      <button type="button" onClick={() => onOpen(id)}>{id}</button>
    </li>)}</ul>
  </section>
}
