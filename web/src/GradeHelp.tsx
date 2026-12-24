import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { X } from 'lucide-react'
import { GradeMark } from './GradeMark'
import type { Grade } from './types'

const bands: [Grade, string, string][] = [
  ['A', '90 to 100', 'Food safety excellence'],
  ['B', '80 to 89', 'Satisfactory compliance'],
  ['C', '70 to 79', 'Marginal compliance'],
  ['U', '69 or less', 'Unsatisfactory compliance'],
]

export function GradeHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose() }}>
    <DialogBackdrop className="backdrop" />
    <DialogContent className="grade-help">
      <header>
        <DialogTitle>How grades work</DialogTitle>
        <DialogClose className="icon-action" aria-label="Close"><X size={20} aria-hidden /></DialogClose>
      </header>
      <p>These grades cover food places, under Ga. Comp. R. & Regs. 511-6-1-.10(2)(l). The inspection score sets the grade.</p>
      <ul>{bands.map(([grade, range, wording]) => <li key={grade}>
        <GradeMark grade={grade} size={44} />
        <b>{range}</b>
        <span className="muted">{wording}</span>
      </li>)}</ul>
      <p>The mark loses corners as the grade drops, so you can tell grades apart without relying on color. An outlined mark with a dash means the source gives no grade.</p>
      <p>A grade describes one visit on one day. Check the score history to see whether it is typical.</p>
    </DialogContent>
  </Dialog>
}
