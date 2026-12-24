import { useEffect, useRef } from 'react'

function usable(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element !== document.body && element.isConnected && element.checkVisibility({ visibilityProperty: true })
}

/** Closing a place or the tray returns focus to what opened it, or the nearest stand-in. */
export function useFocusReturn(selected: string | null, panel: string | null) {
  const openers = useRef(new Map<string, Element | null>())
  const previous = useRef({ selected, panel })

  useEffect(() => {
    const before = previous.current
    previous.current = { selected, panel }
    const closedPlace = !!before.selected && !selected
    const closedPanel = !!before.panel && !panel
    if (!closedPlace && !closedPanel) return
    // Wait for the closed panel to leave and the one behind it to show.
    requestAnimationFrame(() => {
      const fallbacks = closedPlace
        ? [openers.current.get(before.selected!) ?? null, document.querySelector(`[data-result="${CSS.escape(before.selected!)}"]`), document.getElementById('search')]
        : [document.getElementById('saved-toggle')]
      fallbacks.find(usable)?.focus()
    })
  }, [selected, panel])

  return (id: string) => { openers.current.set(id, document.activeElement) }
}
