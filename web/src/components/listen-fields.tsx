import { useId } from 'react'

import { FieldPair, FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { FieldsDialogRow } from '@/components/fields-dialog'
import { advancedListenErrors, type ListenErrors, type ListenValues, type TimeoutFormat } from '@/lib/listen'

type ListenFieldsProps = {
  value: ListenValues
  onChange: (value: ListenValues) => void
  errors?: ListenErrors
  timeoutFormat?: TimeoutFormat
}

function useRows({ value, onChange, errors, timeoutFormat }: ListenFieldsProps) {
  const id = useId()

  return function row(key: keyof ListenValues) {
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
}

function AdvancedListenRows(props: ListenFieldsProps) {
  const row = useRows(props)
  return (
    <>
      <FieldPair>{row('detour')}{row('bind_interface')}</FieldPair>
      <FieldPair>{row('routing_mark')}{row('netns')}</FieldPair>
      <FieldPair>{row('reuse_addr')}{row('disable_tcp_keep_alive')}</FieldPair>
      <FieldPair>{row('tcp_keep_alive')}{row('tcp_keep_alive_interval')}</FieldPair>
      <FieldPair>{row('tcp_fast_open')}{row('tcp_multi_path')}</FieldPair>
      <FieldPair>{row('udp_fragment')}{row('udp_timeout')}</FieldPair>
    </>
  )
}

function ListenFieldsRow({ value, onChange, errors, timeoutFormat }: ListenFieldsProps) {
  const id = useId()
  const invalid = Object.keys(errors ?? {}).some(key => key !== 'listen' && key !== 'listen_port')
  return (
    <FieldsDialogRow id={id} label="高级配置" value={value} onChange={onChange} invalid={invalid}
      validate={(draft) => advancedListenErrors(draft, timeoutFormat)}>
      {(fields) => (
        <FieldSection title="监听字段" action={<SingBoxDocs page="shared/listen" />}>
          <AdvancedListenRows {...fields} timeoutFormat={timeoutFormat} />
        </FieldSection>
      )}
    </FieldsDialogRow>
  )
}

export function ListenFields({ advanced = 'inline', ...props }: ListenFieldsProps & { advanced?: 'inline' | 'dialog' }) {
  const row = useRows(props)
  return (
    <div className="@container">
      <FieldSection title="监听字段" action={<SingBoxDocs page="shared/listen" />}>
        <FieldPair>{row('listen')}{row('listen_port')}</FieldPair>
        {advanced === 'dialog' ? <ListenFieldsRow {...props} /> : <AdvancedListenRows {...props} />}
      </FieldSection>
    </div>
  )
}
