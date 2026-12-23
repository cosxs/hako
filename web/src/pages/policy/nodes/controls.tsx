import { OptionField } from '@/components/fields'
import { SecretField } from '@/components/secret-field'
import { nodeInput, nodePatch, type NodePatch, type NodeValues } from '@/pages/policy/nodes/draft'
import { fieldsByKey } from '@/pages/policy/nodes/fields'

export type NodeFieldProps = {
  values: NodeValues
  invalid: Record<string, string>
  onChange: (patch: NodePatch) => void
}

export function NodeOption({ name, width, choices, itemLabel, message, conflict, ...props }: NodeFieldProps & {
  name: string
  width: string
  choices?: Record<string, string>
  itemLabel?: string
  message?: string
  conflict?: string
}) {
  const { values, invalid, onChange } = props
  const field = fieldsByKey[name]
  if (!field.show(values)) return null
  if (field.kind === 'password') {
    const secret = name === 'private_key_passphrase' ? '私钥口令' : name === 'psk' || name === 'userkey' ? name : '密码'
    return <SecretField id={'node-' + name} label={field.label} width={width} secret={secret}
      value={String(nodeInput(values, field))} error={invalid[name] && name === 'password' ? '请填写密码' : invalid[name]}
      onChange={next => onChange(nodePatch(values, field, next))} />
  }
  const value = nodeInput(values, field)
  const numeric = field.unit || ['server_port', 'alter_id', 'min_idle_session', 'insecure_concurrency', 'transport_max_early_data'].includes(name)
  const input = (
    <OptionField id={'node-' + name} label={field.label} width={width} value={value}
      inputType={numeric ? 'number' : undefined} unit={field.unit} itemLabel={itemLabel}
      choices={choices ?? (field.choices && Object.fromEntries(field.choices))}
      invalid={name in invalid || !!conflict || ((name === 'security' || name === 'snell_version') && !value)}
      error={conflict ?? message ?? invalid[name]} onChange={next => onChange(nodePatch(values, field, next))} />
  )
  return field.disabled
    ? <fieldset className="min-w-0 disabled:opacity-50" disabled={field.disabled(values)}>{input}</fieldset>
    : input
}
