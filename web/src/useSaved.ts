import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@ui-sdk/react/toast'
import type { SavedEntry, SavedStatus } from './types'

const STORAGE_KEY = 'gai.saved'
export const SAVED_STATUSES: SavedStatus[] = ['Want to try', 'Regular', 'Avoid', 'Watching']
export const NOTE_LIMIT = 140
export const COMPARE_LIMIT = 3

export type SavedStore = {
  entries: SavedEntry[]
  get: (id: string) => SavedEntry | undefined
  save: (id: string) => void
  update: (id: string, patch: Partial<Omit<SavedEntry, 'id'>>) => void
  remove: (id: string) => void
  /** Storage is unavailable, so saves last for this visit only. */
  visitOnly: boolean
}

function parseEntries(raw: string | null): SavedEntry[] {
  let value: unknown
  try { value = JSON.parse(raw ?? '[]') } catch { return [] }
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  let compared = 0
  return value.flatMap((item: Partial<SavedEntry> | null) => {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) return []
    seen.add(item.id)
    const cmp = item.cmp === true && compared < COMPARE_LIMIT
    if (cmp) compared++
    return [{
      id: item.id,
      status: SAVED_STATUSES.find(status => status === item.status) ?? 'Want to try',
      note: typeof item.note === 'string' ? item.note.slice(0, NOTE_LIMIT) : '',
      cmp,
    }]
  })
}

function load() {
  try { return { entries: parseEntries(localStorage.getItem(STORAGE_KEY)), visitOnly: false } }
  catch { return { entries: [], visitOnly: true } }
}

export function useSaved(onViewSaved: () => void): SavedStore {
  const [initial] = useState(load)
  const [entries, setEntries] = useState(initial.entries)
  const [visitOnly, setVisitOnly] = useState(initial.visitOnly)
  const current = useRef(entries)

  const commit = useCallback((next: SavedEntry[]) => {
    current.current = next
    setEntries(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      setVisitOnly(false)
      return true
    } catch {
      setVisitOnly(true)
      return false
    }
  }, [])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      current.current = parseEntries(event.newValue)
      setEntries(current.current)
    }
    addEventListener('storage', sync)
    return () => removeEventListener('storage', sync)
  }, [])

  const get = (id: string) => entries.find(entry => entry.id === id)

  function save(id: string) {
    if (current.current.some(entry => entry.id === id)) return
    const stored = commit([...current.current, { id, status: 'Want to try', note: '', cmp: false }])
    toast(stored ? 'Saved' : 'Saved for this visit only', { action: { label: 'View saved', onAction: onViewSaved } })
  }

  function update(id: string, patch: Partial<Omit<SavedEntry, 'id'>>) {
    commit(current.current.map(entry => entry.id === id
      ? { ...entry, ...patch, note: (patch.note ?? entry.note).slice(0, NOTE_LIMIT) }
      : entry))
  }

  function remove(id: string) {
    const index = current.current.findIndex(entry => entry.id === id)
    if (index < 0) return
    const removed = current.current[index]
    commit(current.current.filter(entry => entry.id !== id))
    toast('Removed from saved', {
      action: {
        label: 'Undo',
        onAction: () => {
          if (current.current.some(entry => entry.id === id)) return
          const next = [...current.current]
          next.splice(index, 0, { ...removed, cmp: false })
          commit(next)
        },
      },
    })
  }

  return { entries, get, save, update, remove, visitOnly }
}
