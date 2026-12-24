import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function MultiSelect({
  id,
  items,
  value,
  invalid,
  emptyLabel = '无',
  disabled,
  onChange,
}: {
  id: string
  items: Record<string, string>
  value: string[]
  invalid?: boolean
  emptyLabel?: string
  disabled?: boolean
  onChange: (value: string[]) => void
}) {
  const all = { ...items, ...Object.fromEntries(value.filter((item) => !(item in items)).map((item) => [item, item])) }
  return (
    <Select multiple disabled={disabled} items={all} value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-invalid={invalid} className="w-full">
        <SelectValue>
          {(chosen: string[]) => (chosen.length ? chosen.map((item) => all[item] ?? item).join(', ') : emptyLabel)}
        </SelectValue>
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
}
