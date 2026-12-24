import { useState, type ComponentProps } from 'react'

import {
  Autocomplete, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteList, AutocompleteTrigger,
} from '@/components/reui/autocomplete'

type Props = Pick<ComponentProps<'input'>, 'id' | 'aria-label' | 'aria-invalid' | 'aria-describedby' | 'onBlur' | 'onPaste'> & {
  items: string[] | Record<string, string | number>
  triggerLabel: string
  value: string
  onChange: (value: string) => void
}

export function SuggestionInput({ items, triggerLabel, value, onChange, ...props }: Props) {
  // Opening a populated field shows all choices. Only typing filters the list.
  const [typing, setTyping] = useState(false)
  const options = Array.isArray(items) ? items : Object.keys(items)
  const query = value.trim().toLowerCase()
  const matches = typing ? options.filter(item => item.toLowerCase().includes(query)) : options

  return (
    <Autocomplete items={options} filteredItems={matches} value={value}
      onOpenChange={(_, event) => { if (event.reason !== 'input-change') setTyping(false) }}
      onValueChange={(next, event) => {
        setTyping(event.reason === 'input-change')
        onChange(next)
      }}>
      <div className="relative min-w-0 flex-1">
        <AutocompleteInput {...props} className="pe-8" spellCheck={false} autoComplete="off" />
        <AutocompleteTrigger className="end-2" aria-label={triggerLabel} />
      </div>
      {!!matches.length && (
        <AutocompleteContent>
          <AutocompleteList>
            {(item: string) => (
              <AutocompleteItem key={item} value={item}>
                {item}
                {!Array.isArray(items) && items[item] !== item && (
                  <span className="ml-auto truncate text-xs text-muted-foreground">{items[item]}</span>
                )}
              </AutocompleteItem>
            )}
          </AutocompleteList>
        </AutocompleteContent>
      )}
    </Autocomplete>
  )
}
