import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Check, ChevronDown } from 'lucide-react'

export type Choice = { value: string; label: string }

export function FilterSelect({ label, choices, value, onChange, className = '', marked = false }: {
  label: string
  choices: Choice[]
  value: string
  onChange: (value: string) => void
  className?: string
  /** Outlines the control while it holds anything but its first choice. */
  marked?: boolean
}) {
  return <Select items={choices} value={value} onValueChange={next => onChange(String(next ?? value))}>
    <SelectTrigger className={`filter-select ${className}`} data-on={marked && value !== choices[0].value ? '' : undefined} aria-label={label}>
      <SelectValue />
      <ChevronDown size={16} aria-hidden />
    </SelectTrigger>
    <SelectContent className="popup select-popup" sideOffset={4} alignItemWithTrigger={false}>
      {choices.map(choice => <SelectItem key={choice.value} value={choice.value} className="option">
        {choice.label}
        <SelectItemIndicator><Check size={16} aria-hidden /></SelectItemIndicator>
      </SelectItem>)}
    </SelectContent>
  </Select>
}
