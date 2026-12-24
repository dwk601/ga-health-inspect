import { Component, Suspense, lazy, type ReactNode } from 'react'
import { X } from 'lucide-react'

const AuthPanel = lazy(() => import('./AuthPanel').then(module => ({ default: module.AuthPanel })))

function Fallback({ failed = false, onClose }: { failed?: boolean; onClose: () => void }) {
  return <section className="auth-panel" aria-labelledby="auth-loading-title">
    <div className="section-heading"><h2 id="auth-loading-title">Sign in</h2><button type="button" className="icon-action" onClick={onClose} aria-label="Close" autoFocus><X size={18} aria-hidden /></button></div>
    <p role={failed ? 'alert' : 'status'}>{failed ? 'Could not load sign in. Reload the page to try again.' : 'Loading sign in…'}</p>
    {/* The browser remembers a failed import, so only a reload fetches it again. */}
    {failed && <button type="button" className="button button-primary" onClick={() => location.reload()}>Reload page</button>}
  </section>
}

class ImportBoundary extends Component<{ children: ReactNode; onClose: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <Fallback failed onClose={this.props.onClose} /> : this.props.children }
}

export function AuthDialog({ initialRecovery, onClose }: { initialRecovery: boolean; onClose: () => void }) {
  return <ImportBoundary onClose={onClose}>
    <Suspense fallback={<Fallback onClose={onClose} />}>
      <AuthPanel initialRecovery={initialRecovery} onClose={onClose} onSignedIn={onClose} />
    </Suspense>
  </ImportBoundary>
}
