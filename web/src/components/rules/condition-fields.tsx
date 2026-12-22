import { DnsRcodeInput } from '@/components/dns-rcode-input'
import { StackedField } from '@/components/fields'
import { ListInput } from '@/components/list-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CONDITIONS, conditionValues, ruleSets, validValues, type ConditionChoices } from '@/lib/conditions'
import { label, type Profile } from '@/lib/policy'

// Edit one field at a time. The containing list decides which types are available.
export function ConditionFields({
  profile, groups, id, type, value, invalid, dynamicChoices, onTypeChange, onValueChange,
}: {
  profile: Profile
  groups: string[][]
  dynamicChoices?: ConditionChoices
  id: string
  type: string
  value: string[]
  invalid: boolean
  onTypeChange: (type: string) => void
  onValueChange: (value: string[]) => void
}) {
  const condition = CONDITIONS[type]
  const valueId = `${id}-value`
  const items = Object.fromEntries(groups.flat().map((key) => [key, key]))
  const choices: Record<string, string> = dynamicChoices?.[type] ?? (condition.kind === 'set'
    ? Object.fromEntries(ruleSets(profile).map((set) => [set['.name'], label(set)]))
    : Object.fromEntries((condition.choices ?? []).map((choice) => [choice, choice])))

  const unavailable = type === 'preferred_by' ? value.filter((v) => !Object.hasOwn(choices, v)) : []

  return (
    <>
      <StackedField label="类型" htmlFor={`${id}-type`}>
        <Select items={items} value={type} onValueChange={(next) => next && onTypeChange(next)}>
          <SelectTrigger id={`${id}-type`} className="w-full font-mono text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-96">
            {groups.map((group, index) => (
              <SelectGroup key={group[0]}>
                {index > 0 && <SelectSeparator />}
                {group.map((key) => (
                  <SelectItem key={key} value={key} className="font-mono text-[13px]">{key}</SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </StackedField>
      {condition.kind !== 'flag' && condition.kind !== 'map' && (
        <StackedField label={condition.label} htmlFor={valueId}>
          {condition.kind === 'rcode' ? (
            <DnsRcodeInput id={valueId} value={value[0] ?? ''} invalid={invalid} onChange={(next) => onValueChange([next])} />
          ) : condition.kind === 'set' || condition.kind === 'multiselect' ? (
            <Select multiple items={choices} value={value} onValueChange={onValueChange}>
              <SelectTrigger id={valueId} aria-invalid={invalid} className="w-full font-mono text-[13px]">
                <SelectValue className="min-w-0 truncate">{(values: string[]) => values.map((name) => choices[name] ?? name).join(', ')}</SelectValue>
              </SelectTrigger>
              <SelectContent className="max-h-80">
                {Object.entries(choices).map(([name, text]) => (
                  <SelectItem key={name} value={name} className="font-mono text-[13px]">{text}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : condition.kind === 'choice' ? (
            <Select items={choices} value={value[0] ?? ''} onValueChange={(next) => next && onValueChange([next])}>
              <SelectTrigger id={valueId} aria-invalid={invalid} className="w-full font-mono text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(choices).map(([choice, text]) => (
                  <SelectItem key={choice} value={choice} className="font-mono text-[13px]">{text}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : condition.kind === 'text' ? (
            <Input id={valueId} className="font-mono text-[13px]" value={value[0] ?? ''} aria-invalid={invalid} onChange={(event) => onValueChange([event.target.value])} />
          ) : (
            <ListInput
              id={valueId}
              itemLabel={condition.label}
              suggestions={condition.suggestions}
              value={value}
              invalid={(item) => invalid && !validValues(type, conditionValues(type, [item]))}
              onChange={onValueChange}
            />
          )}
        </StackedField>
      )}
      {unavailable.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
          <span>不可用的服务器 {unavailable.join('、')}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => onValueChange(value.filter((v) => !unavailable.includes(v)))}>
            移除不可用项
          </Button>
        </div>
      )}
      {dynamicChoices?.[type] && !Object.keys(choices).length && (
        <p role="alert" className="text-xs text-destructive">
          {type === 'match_response' ? '请在这条规则之前添加并启用 evaluate'
            : condition.kind === 'map' || type === 'preferred_by' ? '请先添加或启用 local 类型的 DNS 服务器' : '暂无可用选项'}
        </p>
      )}
    </>
  )
}
