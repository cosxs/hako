import { Autocomplete } from '@base-ui/react/autocomplete'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { DNS_RCODES } from '@/lib/dns-rcode'

const codes = Object.keys(DNS_RCODES)

export function DnsRcodeInput({ id, value, invalid, onChange }: {
  id: string
  value: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [typing, setTyping] = useState(false)
  const text = value.trim().toUpperCase()
  const matches = typing ? codes.filter((name) => name.includes(text)) : codes

  return (
    <Autocomplete.Root
      items={codes}
      filteredItems={matches}
      open={open && matches.length > 0}
      onOpenChange={(next, event) => {
        if (event.reason !== 'input-change') setTyping(false)
        setOpen(next)
      }}
      value={value}
      onValueChange={(next, event) => {
        setTyping(event.reason === 'input-change')
        onChange(next.toUpperCase())
      }}
    >
      <Autocomplete.InputGroup render={<InputGroup className="bg-background" />}>
        <Autocomplete.Input id={id} aria-invalid={invalid} spellCheck={false} autoComplete="off"
          render={<InputGroupInput className="font-mono text-[13px]" />} />
        <InputGroupAddon align="inline-end">
          <Autocomplete.Trigger aria-label="选择响应码" render={<InputGroupButton size="icon-xs" />}>
            <ChevronDownIcon className="opacity-60" />
          </Autocomplete.Trigger>
        </InputGroupAddon>
      </Autocomplete.InputGroup>
      <Autocomplete.Portal>
        <Autocomplete.Positioner sideOffset={4} className="z-50">
          <Autocomplete.Popup className="w-(--anchor-width) min-w-40 rounded-md bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10">
            <Autocomplete.List className="max-h-[min(17rem,var(--available-height))] overflow-y-auto p-1">
              {(name: string) => (
                <Autocomplete.Item key={name} value={name}
                  className="flex cursor-default items-center justify-between gap-3 rounded-sm px-2 py-1.5 font-mono text-[13px] outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground">
                  {name}
                  <span className="text-xs text-muted-foreground">{DNS_RCODES[name]}</span>
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  )
}
