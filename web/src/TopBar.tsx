import type { RecordModel } from 'pocketbase'
import { Bookmark, CircleHelp, LogOut, Moon, Sun, UserRound } from 'lucide-react'
import { pb } from './api'

export function TopBar({ savedCount, savedOpen, theme, user, authOpen, onHome, onSaved, onHelp, onTheme, onAccount }: {
  savedCount: number
  savedOpen: boolean
  theme: 'light' | 'dark'
  user: RecordModel | null
  authOpen: boolean
  onHome: () => void
  onSaved: () => void
  onHelp: () => void
  onTheme: () => void
  onAccount: () => void
}) {
  const themeLabel = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
  const signOutLabel = `Sign out ${user?.name ?? ''}`.trim()
  return <div className="brand-bar">
    <h1><a href="/" onClick={event => { event.preventDefault(); onHome() }}>GA Inspect</a></h1>
    <span className="brand-byline">by gongu</span>
    <nav aria-label="Tools">
      <button type="button" id="saved-toggle" className="icon-action" aria-expanded={savedOpen} aria-label={`Saved places, ${savedCount}`} title="Saved places" onClick={onSaved}>
        <Bookmark size={20} aria-hidden />
        {savedCount > 0 && <span className="badge" aria-hidden>{savedCount}</span>}
      </button>
      <button type="button" className="icon-action" aria-haspopup="dialog" aria-label="How grades work" title="How grades work" onClick={onHelp}><CircleHelp size={20} aria-hidden /></button>
      <button type="button" className="icon-action" aria-label={themeLabel} title={themeLabel} onClick={onTheme}>{theme === 'dark' ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}</button>
      {user
        ? <button type="button" id="account" className="icon-action" aria-label={signOutLabel} title={signOutLabel} onClick={() => pb.authStore.clear()}><LogOut size={20} aria-hidden /></button>
        : <button type="button" id="account" className="icon-action" aria-expanded={authOpen} aria-label="Sign in" title="Sign in" onClick={onAccount}><UserRound size={20} aria-hidden /></button>}
    </nav>
  </div>
}
