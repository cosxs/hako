import type { ReactNode } from 'react'

import { ListField, ListInput } from '@/components/list-input'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { label, type Profile } from '@/lib/policy'
import { CONDITION_GROUPS, CONDITIONS, conditionValues, ruleSets, validValues } from '@/lib/rules'
import { cn } from '@/lib/utils'
import { FieldRow, StackedField } from '@/pages/rules/form'

// Both rule dialogs keep one item per row. Choices and rule sets stay selects.
export function ConditionFields({
  profile,
  id,
  type,
  value,
  invalid,
  stacked,
  // several conditions kept as they are, shown and not changed
  extra,
  onTypeChange,
  onValueChange,
}: {
  profile: Profile
  id: string
  type: string
  value: string[]
  invalid: boolean
  stacked?: boolean
  extra?: string
  onTypeChange: (type: string) => void
  onValueChange: (value: string[]) => void
}) {
  const groups = extra ? [...CONDITION_GROUPS, [extra]] : CONDITION_GROUPS
  const items = Object.fromEntries(groups.flat().map((key) => [key, key]))
  const condition = CONDITIONS[type]
  const multiple = type === 'multiple'
  const Wrap = ({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) =>
    stacked ? (
      <StackedField label={label} htmlFor={htmlFor}>
        {children}
      </StackedField>
    ) : (
      <FieldRow label={label} htmlFor={htmlFor}>
        {children}
      </FieldRow>
    )
  const surface = stacked ? '' : 'bg-background'
  const sets: Record<string, string> = Object.fromEntries(ruleSets(profile).map((set) => [set['.name'], label(set)]))
  const listProps = {
    id: `${id}-value`,
    itemLabel: condition?.label ?? '值',
    value,
    invalid: (item: string) => invalid && !validValues(type, conditionValues(type, [item])),
    onChange: onValueChange,
  }

  return (
    <>
      {Wrap({
        label: '类型',
        htmlFor: `${id}-type`,
        children: (
          <Select items={items} value={type} disabled={multiple} onValueChange={(next) => onTypeChange(String(next))}>
            <SelectTrigger id={`${id}-type`} className={cn('w-full font-mono text-[13px]', surface)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-96">
              {groups.map((group, index) => (
                <SelectGroup key={group[0]}>
                  {index > 0 && <SelectSeparator />}
                  {group.map((key) => (
                    <SelectItem key={key} value={key} className="font-mono text-[13px]">
                      {key}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        ),
      })}
      {multiple
        ? Wrap({
            label: '条件',
            htmlFor: `${id}-value`,
            children: <Input id={`${id}-value`} value={value[0] ?? ''} disabled className={cn('font-mono text-[13px]', surface)} />,
          })
        : condition?.kind === 'set'
          ? Wrap({
              label: condition.label,
              htmlFor: `${id}-value`,
              children: (
                <Select multiple items={sets} value={value} onValueChange={onValueChange}>
                  <SelectTrigger id={`${id}-value`} aria-invalid={invalid} className={cn('w-full font-mono text-[13px]', surface)}>
                    <SelectValue className="min-w-0 truncate">{(values: string[]) => values.map((name) => sets[name] ?? name).join(', ')}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {Object.entries(sets).map(([name, text]) => (
                      <SelectItem key={name} value={name} className="font-mono text-[13px]">
                        {text}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ),
            })
          : condition?.kind === 'choice'
            ? Wrap({
                label: condition.label,
                htmlFor: `${id}-value`,
                children: (
                  <Select
                    items={Object.fromEntries(condition.choices!.map((choice) => [choice, choice]))}
                    value={value[0] ?? ''}
                    onValueChange={(next) => onValueChange([String(next)])}
                  >
                    <SelectTrigger id={`${id}-value`} aria-invalid={invalid} className={cn('w-full font-mono text-[13px]', surface)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {condition.choices!.map((choice) => (
                        <SelectItem key={choice} value={choice} className="font-mono text-[13px]">
                          {choice}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ),
              })
            : condition?.kind === 'flag'
              ? null
              : stacked
                ? Wrap({ label: listProps.itemLabel, htmlFor: listProps.id, children: <ListInput {...listProps} /> })
                : <ListField label={listProps.itemLabel} {...listProps} />}
    </>
  )
}
