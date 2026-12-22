import { useId } from 'react'

import { OptionField } from '@/components/fields'
import { changeOption, isObject, type ClientOptions, type OptionErrors } from '@/lib/client-fields'

type Choices = Record<string, string>
export type ClientFieldsProps = {
  value: ClientOptions
  onChange: (value: ClientOptions) => void
  errors?: OptionErrors
}

export function namedChoices(...items: string[]) {
  return Object.fromEntries(items.map((item) => [item, item]))
}

export function choices(...items: string[]) {
  return { '': '默认', ...namedChoices(...items) }
}

export const fragmentModes = namedChoices('segment', 'disorder', 'record')
export const spoofMethods = namedChoices('wrong-sequence', 'wrong-checksum', 'wrong-ack', 'wrong-md5', 'wrong-timestamp')

type Control = 'text' | 'switch' | 'requiredSwitch' | 'lines' | 'number' | 'mbps' | Choices

export function useClientRows({ value, onChange, errors }: ClientFieldsProps, width?: string) {
  const id = useId()
  return function row(key: string, control: Control = 'text', parent?: string, itemLabel?: string) {
    const path = parent ? `${parent}.${key}` : key
    const group = parent ? value[parent] : value
    const fields = isObject(group) ? group : {}
    const raw = fields[key]
    const text = Array.isArray(raw) ? raw.join('\n') : String(raw ?? '')
    const current = control === 'requiredSwitch' ? true
      : control === 'switch' ? raw === true
      : itemLabel ? (Array.isArray(raw) ? raw.map(String) : text ? [text] : [])
      : text

    function change(input: string | boolean | string[]) {
      const next = changeOption(fields, key, input, control === 'number' || control === 'mbps')
      if (!parent) return onChange(next)
      onChange(changeOption(value, parent, Object.keys(next).length ? next : ''))
    }

    return (
      <OptionField
        id={`${id}-${path}`}
        label={key}
        width={key === 'certificate_public_key_sha256' ? 'w-full @min-[34rem]:w-1/2' : width}
        value={current}
        switchDisabled={control === 'requiredSwitch'}
        itemLabel={itemLabel}
        unit={control === 'mbps' ? 'Mbps' : undefined}
        inputType={control === 'mbps' ? 'number' : undefined}
        choices={typeof control === 'object' ? control : undefined}
        multiline={control === 'lines'}
        invalid={!!errors?.[path]}
        error={errors?.[path]}
        onChange={change}
      />
    )
  }
}
