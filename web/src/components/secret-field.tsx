import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { Field, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'

export function SecretField({ id, label, secret, width, value, error, onChange, action, required, disabled }: {
  id: string
  label: string
  secret: string
  width: string
  value: string
  error?: string
  onChange: (value: string) => void
  action?: ReactNode
  required?: boolean
  disabled?: boolean
}) {
  const [reveal, setReveal] = useState(false)
  return (
    <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
      <FieldLabel htmlFor={id} className="font-mono text-[13px]">
        {label}
        {required && <span aria-hidden="true" className="text-destructive">*</span>}
      </FieldLabel>
      <div className={width}>
        <InputGroup className="bg-background">
          <InputGroupInput id={id} type={reveal ? 'text' : 'password'} autoComplete="new-password"
            autoCapitalize="none" spellCheck={false} required={required} disabled={disabled}
            value={value} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
            onChange={(event) => onChange(event.target.value)} />
          <InputGroupAddon align="inline-end">
            {action}
            <InputGroupButton type="button" size="icon-xs" aria-label={reveal ? '隐藏' + secret : '显示' + secret} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOffIcon /> : <EyeIcon />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {error && <p id={id + '-error'} role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
    </Field>
  )
}
