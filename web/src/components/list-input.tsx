import { PlusIcon, XIcon } from 'lucide-react'
import { Fragment, type ComponentProps } from 'react'

import { SuggestionInput } from '@/components/suggestion-input'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel, FieldError } from '@/components/ui/field'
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
      {rows.map((item, index) => {
        const input: ComponentProps<'input'> = {
          id: index === 0 ? id : `${id}-${index}`,
          'aria-label': index === 0 ? undefined : `${itemLabel} ${index + 1}`,
          'aria-invalid': errors?.[index] ? true : typeof invalid === 'function' ? invalid(item) : invalid,
          'aria-describedby': errors?.[index] ? `${id}-error-${index}` : undefined,
          onBlur,
          onPaste(event) {
            const text = event.clipboardData.getData('text/plain')
            if (!/[\r\n]/.test(text)) return
            event.preventDefault()
            const target = event.currentTarget
            const merged = item.slice(0, target.selectionStart ?? 0) + text + item.slice(target.selectionEnd ?? item.length)
            replace(index, ...merged.split(/\r\n?|\n/).filter(line => line.trim()))
          },
        }
        const remove = (rows.length > 1 || item) && (
          <InputGroupButton size="icon-xs" aria-label={`移除${itemLabel} ${index + 1}`} onClick={() => replace(index)}>
            <XIcon className="size-3.5" />
          </InputGroupButton>
        )
        return (
          <Fragment key={index}>
            {suggestions?.length ? (
              <div className="flex items-center gap-1">
                <SuggestionInput {...input} triggerLabel={`选择${itemLabel}`} items={suggestions} value={item} onChange={next => replace(index, next)} />
                {remove}
              </div>
            ) : (
              <InputGroup>
                <InputGroupInput {...input} spellCheck={false}
                  value={item} onChange={event => replace(index, event.target.value)} />
                {remove && <InputGroupAddon align="inline-end">{remove}</InputGroupAddon>}
              </InputGroup>
            )}
            {errors?.[index] && <FieldError id={`${id}-error-${index}`}>{errors[index]}</FieldError>}
          </Fragment>
        )
      })}
      <Button type="button" variant="ghost" size="xs" className="self-start" onClick={() => onChange([...rows, ''])}>
        <PlusIcon />
        添加{itemLabel}
      </Button>
    </div>
  )
}

export function ListField({ label, ...props }: ListInputProps & { label: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={props.id}>{label}</FieldLabel>
      <ListInput {...props} />
    </Field>
  )
}
