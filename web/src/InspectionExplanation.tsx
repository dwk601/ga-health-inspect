import { useEffect, useRef, useState } from 'react'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Toggle, ToggleGroup } from '@ui-sdk/react/toggle'
import { useAI } from './AIUsage'
import { aiUserId } from './api'
import type { AIAnswer, AISelection } from './types'

export function InspectionExplanation(props: { selections: AISelection[]; task?: 'explain' | 'compare' }) {
  const ai = useAI()
  return ai.userId ? <ExplanationSession key={ai.userId} {...props} /> : null
}

function ExplanationSession({ selections, task = 'explain' }: { selections: AISelection[]; task?: 'explain' | 'compare' }) {
  const ai = useAI()
  const [answer, setAnswer] = useState<AIAnswer | null>(null)
  const [translation, setTranslation] = useState<AIAnswer | null>(null)
  const [language, setLanguage] = useState<'en' | 'es'>('en')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  function cancel() { controller.current?.abort(); setBusy(false) }
  async function explain(target: 'en' | 'es' = 'en') {
    if (!ai.allowed) return
    controller.current?.abort()
    const next = new AbortController(); controller.current = next
    setBusy(true); setError('')
    try {
      const data = await ai.request<AIAnswer>('explain', { task, selections, language: target }, next.signal)
      if (!next.signal.aborted && aiUserId() === ai.userId) {
        if (target === 'es') { setTranslation(data); if (data.original) setAnswer(data.original) }
        else { setAnswer(data); setTranslation(null) }
        setLanguage(target)
      }
    } catch (failure) {
      if (!next.signal.aborted && aiUserId() === ai.userId) setError((failure as Error).message)
    } finally { if (!next.signal.aborted) setBusy(false) }
  }
  const displayed = language === 'es' && translation ? translation : answer
  return <div className="ai-explanation">
    {task === 'compare' && <p className="muted">Optional AI help sends these public inspection records to the configured AI provider, not your account or device location.</p>}
    <div className="ai-actions"><button type="button" className="button" disabled={busy || !ai.allowed} onClick={() => void explain()}>{busy ? 'Explaining…' : task === 'compare' ? 'Explain differences with AI' : 'Explain findings with AI'}</button>{busy && <button type="button" className="button" onClick={cancel}>Cancel</button>}</div>
    <p role="status">{error}</p>
    {answer && <>
      <h3>AI explanation</h3>
      <p className="muted">May contain mistakes. Citations identify records, not proof of each claim. This is not an assessment of current safety or a score interpretation.</p>
      <ToggleGroup className="ai-actions ai-language" aria-label="Explanation language" value={[language]} deselectable={false} onValueChange={(value, details) => {
        if (value[0] === 'en') setLanguage('en')
        else if (translation) setLanguage('es')
        else { details.cancel(); void explain('es') }
      }}>
        <Toggle value="en" onClick={cancel}>English</Toggle>
        <Toggle value="es" lang="es" disabled={busy || (!translation && !ai.allowed)}>Español</Toggle>
      </ToggleGroup>
      {language === 'es' && <p>Machine translation of the English AI explanation. The official report is unchanged.</p>}
      <ul>{displayed?.bullets.map((bullet, index) => <li key={index}><span lang={language}>{bullet.text}</span><ul className="ai-citations">{bullet.citations.map(id => {
        const source = answer.sources.find(item => item.id === id)
        return source && <li key={id}>{source.url ? <a href={source.url} target="_blank" rel="noreferrer">{source.label} (original report)</a> : <span>{source.label} (record on this page)</span>}</li>
      })}</ul></li>)}</ul>
      <Collapsible>
        <CollapsibleTrigger>Check this explanation</CollapsibleTrigger>
        <CollapsiblePanel render={<p />}>Do not rely on uncertain AI text. Check the original report using the citations above and contact the issuing authority about its records. No report has been submitted by this app.</CollapsiblePanel>
      </Collapsible>
    </>}
  </div>
}
