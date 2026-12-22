import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { useState } from 'react'

import { OptionField } from '@/components/fields'
import { Field, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { nodeInput, nodePatch, type NodePatch, type NodeValues } from '@/pages/policy/nodes/draft'
import { fieldsByKey } from '@/pages/policy/nodes/fields'

export type NodeFieldProps = {
  values: NodeValues
  invalid: Record<string, string>
  onChange: (patch: NodePatch) => void
}

function NodeSecret({ name, title, width, values, invalid, onChange }: NodeFieldProps & {
  name: string
  title: string
  width: string
}) {
  const [reveal, setReveal] = useState(false)
  const id = 'node-' + name
  const field = fieldsByKey[name]
  const secretName = name === 'private_key_passphrase' ? '私钥口令' : name === 'psk' || name === 'userkey' ? name : '密码'
  return (
    <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
      <FieldLabel htmlFor={id} className="font-mono text-[13px]">{title}</FieldLabel>
      <div className={width}>
        <InputGroup className="bg-background">
          <InputGroupInput id={id} type={reveal ? 'text' : 'password'} autoComplete="new-password"
            value={String(nodeInput(values, field))} aria-invalid={name in invalid}
            onChange={(event) => onChange(nodePatch(values, field, event.target.value))} />
          <InputGroupAddon align="inline-end">
            <InputGroupButton type="button" size="icon-xs" aria-label={reveal ? '隐藏' + secretName : '显示' + secretName} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOffIcon /> : <EyeIcon />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {name in invalid && <p role="alert" className="mt-1 text-xs text-destructive">{name === 'password' ? '请填写密码' : invalid[name]}</p>}
      </div>
    </Field>
  )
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
  if (field.kind === 'password') return <NodeSecret {...props} name={name} title={field.label} width={width} />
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
