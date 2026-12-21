import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

// several of the items chosen; none chosen shows as such
export function MultiSelect({
  id,
  items,
  value,
  invalid,
  disabled,
  onChange,
}: {
  id: string
  items: Record<string, string>
  value: string[]
  invalid?: boolean
  disabled?: boolean
  onChange: (value: string[]) => void
}) {
  const all = { ...items, ...Object.fromEntries(value.filter((item) => !(item in items)).map((item) => [item, item])) }
  return (
    <Select multiple disabled={disabled} items={all} value={value} onValueChange={(next) => onChange(next as string[])}>
      <SelectTrigger id={id} aria-invalid={invalid} className="w-full bg-background font-mono text-[13px]">
        <SelectValue className={cn('min-w-0 truncate', !value.length && 'text-muted-foreground')}>
          {(chosen: string[]) => (chosen.length ? chosen.map((item) => all[item] ?? item).join(', ') : '无')}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {Object.entries(all).map(([item, text]) => (
          <SelectItem key={item} value={item} className="font-mono text-[13px]">
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
