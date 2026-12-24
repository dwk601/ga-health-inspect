import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { bindLayer } from '@ui-sdk/core'
import { Drawer, DrawerContent, DrawerHandle, DrawerTitle } from '@ui-sdk/react/drawer'

export type Snap = 'low' | 'mid' | 'full'
const LOW = 86
const MID_SHARE = 0.54
const MID_LIMIT = 430
const TOP_GAP = 8

function sheetHeights(topBar: number): Record<Snap, number> {
  const room = (window.visualViewport?.height ?? innerHeight) - topBar
  return { low: LOW, mid: Math.round(Math.min(room * MID_SHARE, MID_LIMIT)), full: Math.round(room - TOP_GAP) }
}

export function useSheetHeights(topBar: HTMLElement | null) {
  const [heights, setHeights] = useState(() => sheetHeights(0))
  useEffect(() => {
    const measure = () => setHeights(sheetHeights(topBar?.offsetHeight ?? 0))
    measure()
    addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    return () => { removeEventListener('resize', measure); window.visualViewport?.removeEventListener('resize', measure) }
  }, [topBar])
  return heights
}

const handleLabels: Record<Snap, string> = { low: 'Panel collapsed. Expand', mid: 'Panel half open. Expand fully', full: 'Panel fully open. Collapse' }

/**
 * The panels live in one element that moves between the desktop grid and the phone sheet,
 * so crossing the breakpoint keeps their state.
 */
export function WorkspaceSheet({ phone, top, snap, heights, onSnap, onEscape, children }: {
  phone: boolean
  /** The panel the phone sheet shows. */
  top: string
  snap: Snap
  heights: Record<Snap, number>
  onSnap: (snap: Snap) => void
  onEscape: () => void
  children: ReactNode
}) {
  const [panels] = useState(() => Object.assign(document.createElement('div'), { className: 'panels' }))
  const attach = useCallback((slot: HTMLDivElement | null) => { slot?.append(panels) }, [panels])
  const escape = useRef(onEscape)
  escape.current = onEscape
  // The drawer takes every Escape but never closes, so the panels sit above it as a layer of their own.
  useEffect(() => phone ? bindLayer(panels, { onDismiss: reason => { if (reason === 'escape-key') escape.current() } }) : undefined, [phone, panels])
  // Set while rendering: a panel focuses its heading as it mounts, and hidden elements refuse focus.
  panels.dataset.top = top
  // The drawer restarts its settle when it sees a new list of points.
  const points = useMemo(() => [heights.low, heights.mid, heights.full], [heights])
  return <>
    {/* A swipe settles on whatever snapPoint holds when onSnapPointChange returns, hence flushSync. */}
    {phone ? <Drawer open modal={false} dismissible={false} closeOnOutsidePress={false} expandOnScroll={false} driver="pointer"
      snapPoints={points} snapPoint={heights[snap]}
      onSnapPointChange={next => flushSync(() => onSnap((['low', 'mid', 'full'] as const)[points.indexOf(next as number)] ?? 'mid'))}>
      <DrawerContent className="sheet" initialFocus="none" style={{ height: heights.full, ['--sheet-shown' as string]: `${heights[snap]}px` }}>
        <DrawerTitle className="sr-only">Results and place details</DrawerTitle>
        <DrawerHandle className="grip" aria-label={handleLabels[snap]} />
        <div className="sheet-body" ref={attach} />
      </DrawerContent>
    </Drawer> : <div className="desk-slot" ref={attach} />}
    {createPortal(children, panels)}
  </>
}
