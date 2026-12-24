import { PlusIcon, XIcon } from 'lucide-react'

import { ChoiceSelect } from '@/components/choice-select'
import { ListInput } from '@/components/list-input'
import { SuggestionInput } from '@/components/suggestion-input'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'

type Group = { key: string; values: string[] }

// Keep groups as rows until validation so duplicate or incomplete keys cannot
// overwrite existing values while the user is still editing.
export function KeyedListInput({
  id, keyLabel, itemLabel, suggestions = [], choices, value, onChange, invalid, validKey, validItem,
}: {
  id: string
  keyLabel: string
  itemLabel: string
  suggestions?: [string, string][]
  choices?: Record<string, string>
  value: Group[]
  onChange: (groups: Group[]) => void
  invalid: boolean
  validKey: (key: string) => boolean
  validItem: (item: string) => boolean
}) {
  function update(index: number, patch: Partial<Group>) {
    onChange(value.map((group, i) => i === index ? { ...group, ...patch } : group))
  }
  const names = Object.fromEntries(suggestions)
  const unused = choices && Object.keys(choices).filter((key) => !value.some((group) => group.key === key))
  return (
    <FieldGroup>
      {value.map((group, index) => {
        const keyId = `${id}-key-${index}`
        const itemId = `${id}-items-${index}`
        const name = group.key.trim()
        const duplicate = value.some((other, i) => i !== index && other.key.trim() === name)
        const empty = !group.values.some((line) => line.trim())
        return (
          <FieldGroup key={index}>
            <Field data-invalid={invalid && (!validKey(name) || duplicate)}>
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor={keyId}>{keyLabel} {index + 1}</FieldLabel>
                {value.length > 1 && (
                  <Button type="button" variant="ghost" size="icon-xs" aria-label={`移除${keyLabel} ${index + 1}`}
                    onClick={() => onChange(value.filter((_, i) => i !== index))}>
                    <XIcon />
                  </Button>
                )}
              </div>
              {choices ? (
                <ChoiceSelect
                  id={keyId} value={group.key}
                  items={Object.fromEntries(Object.entries(choices).filter(([key]) => key === name || unused?.includes(key)))}
                  invalid={invalid && (!validKey(name) || duplicate)}
                  onChange={(key) => update(index, { key })}
                />
              ) : (
                <SuggestionInput id={keyId} triggerLabel={`选择${keyLabel}`} items={names} value={group.key} onChange={key => update(index, { key })}
                  aria-invalid={invalid && (!validKey(name) || duplicate)} />
              )}
            </Field>
            <Field data-invalid={invalid && (empty || group.values.some(item => !validItem(item)))}>
              <FieldLabel htmlFor={itemId}>{itemLabel}</FieldLabel>
              <ListInput
                id={itemId} itemLabel={itemLabel} value={group.values} onChange={(values) => update(index, { values })}
                invalid={(item) => invalid && (empty || !validItem(item))}
              />
            </Field>
          </FieldGroup>
        )
      })}
      {(!unused || unused.length > 0) && (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => onChange([...value, { key: unused?.[0] ?? '', values: [] }])}>
          <PlusIcon /> 添加{keyLabel}
        </Button>
      )}
    </FieldGroup>
  )
}
