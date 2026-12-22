import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ChoiceGroup } from '@/lib/rules'

// the outbound of a rule: DIRECT first, then the nodes, then policy groups
export function OutboundSelect({
  id,
  choices,
  value,
  invalid,
  onChange,
}: {
  id: string
  choices: ChoiceGroup[]
  value: string
  invalid?: boolean
  onChange: (value: string) => void
}) {
  const items = Object.fromEntries(choices.flatMap((group) => group.items))
  return (
    <Select items={items} value={value in items ? value : null} onValueChange={(next) => onChange(String(next ?? ''))}>
      <SelectTrigger id={id} aria-invalid={invalid} className="w-full bg-background">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {choices.map((group, index) => (
          <SelectGroup key={group.title || index}>
            {index > 0 && <SelectSeparator />}
            {group.title && <SelectLabel>{group.title}</SelectLabel>}
            {group.items.map(([item, text]) => (
              <SelectItem key={item} value={item}>
                {text}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}
