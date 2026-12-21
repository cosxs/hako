import { PlusIcon, XIcon } from 'lucide-react'
import { Fragment } from 'react'

import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'

type ListInputProps = {
  id: string
  itemLabel: string
  value: string[]
  onChange: (items: string[]) => void
  onBlur?: () => void
  invalid?: boolean | ((item: string) => boolean)
  errors?: Record<number, string>
  suggestions?: string[]
}

// Keep empty rows while editing. Each form owns validation and serialization.
export function ListInput({ id, itemLabel, value, onChange, onBlur, invalid, errors, suggestions }: ListInputProps) {
  const rows = value.length ? value : ['']

  function replace(index: number, ...items: string[]) {
    onChange([...rows.slice(0, index), ...items, ...rows.slice(index + 1)])
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {suggestions && (
        <datalist id={`${id}-suggestions`}>
          {suggestions.map((item) => <option key={item} value={item} />)}
        </datalist>
      )}
      {rows.map((item, index) => (
        <Fragment key={index}>
          <InputGroup className="bg-background">
            <InputGroupInput
              id={index === 0 ? id : `${id}-${index}`}
              list={suggestions ? `${id}-suggestions` : undefined}
              aria-label={index === 0 ? undefined : `${itemLabel} ${index + 1}`}
              aria-invalid={errors?.[index] ? true : typeof invalid === 'function' ? invalid(item) : invalid}
              aria-describedby={errors?.[index] ? `${id}-error-${index}` : undefined}
              className="font-mono text-[13px]"
              spellCheck={false}
              value={item}
              onChange={(event) => replace(index, event.target.value)}
              onBlur={onBlur}
              onPaste={(event) => {
                const text = event.clipboardData.getData('text/plain')
                if (!/[\r\n]/.test(text)) return
                event.preventDefault()
                const input = event.currentTarget
                const merged = item.slice(0, input.selectionStart ?? 0) + text + item.slice(input.selectionEnd ?? item.length)
                replace(index, ...merged.split(/\r\n?|\n/).filter((line) => line.trim()))
              }}
            />
            {(rows.length > 1 || item) && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" aria-label={`移除${itemLabel} ${index + 1}`} onClick={() => replace(index)}>
                  <XIcon className="size-3.5" />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
          {errors?.[index] && <p id={`${id}-error-${index}`} role="alert" className="text-xs text-destructive">{errors[index]}</p>}
        </Fragment>
      ))}
      <Button type="button" variant="ghost" size="xs" className="-ml-1.5 self-start text-muted-foreground" onClick={() => onChange([...rows, ''])}>
        <PlusIcon />
        添加{itemLabel}
      </Button>
    </div>
  )
}

// A normal settings row aligns its label with the first input in the list.
export function ListField({ label, ...props }: ListInputProps & { label: string }) {
  return (
    <Field orientation="horizontal" className="items-start gap-4 py-2.5">
      <FieldContent className="min-h-9 min-w-0 justify-center">
        <FieldLabel htmlFor={props.id} className="font-normal">{label}</FieldLabel>
      </FieldContent>
      <div className="w-2/3 min-w-0 shrink-0">
        <ListInput {...props} />
      </div>
    </Field>
  )
}
