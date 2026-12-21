import { PlusIcon, XIcon } from 'lucide-react'

import { ChoiceSelect } from '@/components/choice-select'
import { ListInput } from '@/components/list-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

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
  const unused = choices && Object.keys(choices).filter((key) => !value.some((group) => group.key === key))
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <datalist id={`${id}-suggestions`}>
        {suggestions.map(([key, label]) => <option key={key} value={key} label={label} />)}
      </datalist>
      {value.map((group, index) => {
        const keyId = `${id}-key-${index}`
        const itemId = `${id}-items-${index}`
        const name = group.key.trim()
        const duplicate = value.some((other, i) => i !== index && other.key.trim() === name)
        const empty = !group.values.some((line) => line.trim())
        return (
          <div key={index} className="flex min-w-0 flex-col gap-2 rounded-lg bg-muted px-3.5 pt-3 pb-2">
            <div className="flex items-center justify-between">
              <label htmlFor={keyId} className="text-[13px] font-medium">{keyLabel} {index + 1}</label>
              {value.length > 1 && (
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`移除${keyLabel} ${index + 1}`}
                  onClick={() => onChange(value.filter((_, i) => i !== index))}>
                  <XIcon />
                </Button>
              )}
            </div>
            {choices ? (
              <ChoiceSelect
                id={keyId} mono value={group.key}
                items={Object.fromEntries(Object.entries(choices).filter(([key]) => key === name || unused?.includes(key)))}
                invalid={invalid && (!validKey(name) || duplicate)}
                onChange={(key) => update(index, { key })}
              />
            ) : (
              <Input
                id={keyId} className="bg-background font-mono text-[13px]" autoComplete="off" spellCheck={false}
                list={`${id}-suggestions`} value={group.key} onChange={(e) => update(index, { key: e.target.value })}
                aria-invalid={invalid && (!validKey(name) || duplicate)}
              />
            )}
            <label htmlFor={itemId} className="mt-1 text-[13px] font-medium">{itemLabel}</label>
            <ListInput
              id={itemId} itemLabel={itemLabel} value={group.values} onChange={(values) => update(index, { values })}
              invalid={(item) => invalid && (empty || !validItem(item))}
            />
          </div>
        )
      })}
      {(!unused || unused.length > 0) && (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => onChange([...value, { key: unused?.[0] ?? '', values: [] }])}>
          <PlusIcon /> 添加{keyLabel}
        </Button>
      )}
    </div>
  )
}
