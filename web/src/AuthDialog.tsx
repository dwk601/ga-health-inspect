import { Component, Suspense, lazy, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'

const createAuthPanel = () => lazy(() => import('./AuthPanel').then(({ AuthPanel }) => ({ default: AuthPanel })))

function Fallback({ failed = false, onClose, onRetry }: { failed?: boolean; onClose: () => void; onRetry?: () => void }) {
  return <section className="auth-panel" aria-labelledby="auth-loading-title">
    <div className="section-heading"><h2 id="auth-loading-title">Sign in</h2><button type="button" className="icon-action" onClick={onClose} aria-label="Close" autoFocus><X size={18} aria-hidden /></button></div>
    <p role={failed ? 'alert' : 'status'}>{failed ? 'Could not load sign in. Try again.' : 'Loading sign in…'}</p>
    {failed && <button type="button" className="button button-primary" onClick={onRetry}>Try again</button>}
  </section>
}

class ImportBoundary extends Component<{ children: ReactNode; onClose: () => void; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <Fallback failed onClose={this.props.onClose} onRetry={this.props.onRetry} /> : this.props.children }
}

export function AuthDialog({ initialRecovery, onClose }: { initialRecovery: boolean; onClose: () => void }) {
  const [panel, setPanel] = useState(() => ({ Component: createAuthPanel(), attempt: 0 }))
  // A failed lazy import is cached, so a retry needs a new one.
  const retry = () => setPanel(({ attempt }) => ({ Component: createAuthPanel(), attempt: attempt + 1 }))
  return <ImportBoundary key={panel.attempt} onClose={onClose} onRetry={retry}>
    <Suspense fallback={<Fallback onClose={onClose} />}>
      <panel.Component initialRecovery={initialRecovery} onClose={onClose} onSignedIn={onClose} />
    </Suspense>
  </ImportBoundary>
}
