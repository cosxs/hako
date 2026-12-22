import { useId } from 'react'

import { FieldPair, FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { FieldsDialogRow } from '@/components/fields-dialog'
import { advancedListenErrors, type ListenErrors, type ListenValues, type TimeoutFormat } from '@/lib/listen'

type ListenKey = keyof ListenValues
const BASIC: ListenKey[] = ['listen', 'listen_port']
const ADVANCED: ListenKey[] = [
  'detour', 'bind_interface',
  'routing_mark', 'netns',
  'reuse_addr', 'disable_tcp_keep_alive',
  'tcp_keep_alive', 'tcp_keep_alive_interval',
  'tcp_fast_open', 'tcp_multi_path',
  'udp_fragment', 'udp_timeout',
]

type ListenFieldsProps = {
  value: ListenValues
  onChange: (value: ListenValues) => void
  errors?: ListenErrors
  timeoutFormat?: TimeoutFormat
}

type RowsProps = ListenFieldsProps & { keys: ListenKey[] }

function ListenRows({ keys, value, onChange, errors, timeoutFormat }: RowsProps) {
  const id = useId()

  function row(key: ListenKey) {
    const error = errors?.[key]
    const seconds = key === 'udp_timeout' && timeoutFormat === 'seconds'
    return (
      <OptionField
        id={`${id}-${key}`}
        label={key}
        value={value[key]}
        unit={seconds ? '秒' : undefined}
        inputType={seconds ? 'number' : undefined}
        inputProps={{ inputMode: key === 'listen_port' ? 'numeric' : undefined, autoComplete: 'off', spellCheck: false }}
        invalid={!!error}
        error={error}
        onChange={(next) => !Array.isArray(next) && onChange({ ...value, [key]: next })}
      />
    )
  }

  const rows = []
  for (let i = 0; i < keys.length; i += 2) {
    rows.push(<FieldPair key={keys[i]}>{row(keys[i])}{keys[i + 1] && row(keys[i + 1])}</FieldPair>)
  }
  return rows
}

function ListenFieldsRow({ keys, value, onChange, errors, timeoutFormat }: RowsProps) {
  const id = useId()
  const invalid = keys.some(key => errors?.[key])
  function validate(draft: ListenValues) {
    const issues = advancedListenErrors(draft, timeoutFormat)
    const visible: ListenErrors = {}
    for (const key of keys) if (issues[key]) visible[key] = issues[key]
    return visible
  }
  return (
    <FieldsDialogRow id={id} label="高级配置" value={value} onChange={onChange} invalid={invalid} validate={validate}>
      {(fields) => (
        <FieldSection title="监听字段" action={<SingBoxDocs page="shared/listen" />}>
          <ListenRows {...fields} keys={keys} timeoutFormat={timeoutFormat} />
        </FieldSection>
      )}
    </FieldsDialogRow>
  )
}

type ListenSectionProps = ListenFieldsProps & {
  advanced?: 'inline' | 'dialog'
  hiddenFields?: readonly ListenKey[]
}

export function ListenFields({ advanced = 'inline', hiddenFields = [], ...props }: ListenSectionProps) {
  const basic = BASIC.filter(key => !hiddenFields.includes(key))
  const extra = ADVANCED.filter(key => !hiddenFields.includes(key))
  if (!basic.length && !extra.length) return null
  return (
    <div className="@container">
      <FieldSection title="监听字段" action={<SingBoxDocs page="shared/listen" />}>
        <ListenRows {...props} keys={advanced === 'dialog' ? basic : [...basic, ...extra]} />
        {advanced === 'dialog' && extra.length > 0 && <ListenFieldsRow {...props} keys={extra} />}
      </FieldSection>
    </div>
  )
}
