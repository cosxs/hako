import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { useState } from 'react'

import { Field, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { nodeInput, nodePatch, type NodePatch, type NodeValues } from '@/lib/node-draft'
import { NODE_FIELDS } from '@/lib/node-fields'

export type NodeFieldProps = {
  values: NodeValues
  invalid: Record<string, string>
  onChange: (patch: NodePatch) => void
}

export function NodeSecret({ name, title, width, values, invalid, onChange }: NodeFieldProps & {
  name: string
  title: string
  width: string
}) {
  const [reveal, setReveal] = useState(false)
  const id = 'node-' + name
  const field = NODE_FIELDS.find(entry => entry.key === name)!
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
