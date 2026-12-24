import { XIcon } from 'lucide-react'
import { useRef } from 'react'

import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type ChoiceSelectProps = {
  id: string
  items: Record<string, string>
  value: string
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  clearLabel?: string
  onChange: (value: string) => void
}

export function ChoiceSelect({ id, items, value, placeholder, disabled, invalid, clearLabel, onChange }: ChoiceSelectProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const canClear = !!clearLabel && !!value
  // Keep an unknown saved value visible without offering it as a new detour.
  const missing = !!value && !Object.hasOwn(items, value)
  const all = missing && !clearLabel ? { ...items, [value]: value } : items
  const select = (
    <Select
      items={all}
      disabled={disabled}
      value={Object.hasOwn(all, value) ? value : null}
      onValueChange={(next) => {
        // Removing a missing option can emit null after a selection. An explicit empty choice is ''.
        if (next != null) onChange(next)
      }}
    >
      <SelectTrigger ref={trigger} id={id} aria-invalid={invalid} className={canClear ? 'min-w-0 grow' : 'w-full'}>
        <SelectValue placeholder={missing ? value : placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {Object.entries(all).map(([item, text]) => (
            <SelectItem key={item} value={item}>
              {text}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
  if (!canClear) return select
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      {select}
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={clearLabel}
        title={clearLabel}
        disabled={disabled}
        onClick={() => {
          onChange('')
          trigger.current?.focus()
        }}
      >
        <XIcon />
      </Button>
    </div>
  )
}
