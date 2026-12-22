import { XIcon } from 'lucide-react'
import { useRef } from 'react'

import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

type ChoiceSelectProps = {
  id: string
  items: Record<string, string>
  value: string
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  mono?: boolean
  clearLabel?: string
  onChange: (value: string) => void
}

export function ChoiceSelect({ id, items, value, placeholder, disabled, invalid, mono, clearLabel, onChange }: ChoiceSelectProps) {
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
      <SelectTrigger
        ref={trigger}
        id={id}
        aria-invalid={invalid}
        className={cn('w-full bg-background data-placeholder:text-foreground', mono && 'font-mono text-[13px]')}
      >
        <SelectValue className={canClear ? 'min-w-0 pr-6' : undefined} placeholder={missing ? value : placeholder} />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {Object.entries(all).map(([item, text]) => (
          <SelectItem key={item} value={item} className={cn(mono && 'font-mono text-[13px]')}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
  if (!clearLabel) return select
  return (
    <div className="relative min-w-0">
      {select}
      {canClear && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="absolute top-1/2 right-7 -translate-y-1/2 text-muted-foreground"
          aria-label={clearLabel}
          title={clearLabel}
          disabled={disabled}
          onClick={() => {
            onChange('')
            trigger.current?.focus()
          }}
        >
          <XIcon className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
