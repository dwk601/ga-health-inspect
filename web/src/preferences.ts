import { useState } from 'react'

/** Storage can be blocked, so preferences then last for this visit only. */
export function readPreference(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

export function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* kept in state only */ }
}

export type Theme = 'light' | 'dark'

// Applied immediately, so the map reads the new colors in the same render.
function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.style.colorScheme = theme
}

function initialTheme(): Theme {
  const stored = readPreference('theme')
  const theme = stored === 'light' || stored === 'dark' ? stored : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  applyTheme(theme)
  return theme
}

export function useTheme() {
  const [theme, setTheme] = useState(initialTheme)
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    writePreference('theme', next)
    setTheme(next)
  }
  return [theme, toggleTheme] as const
}
