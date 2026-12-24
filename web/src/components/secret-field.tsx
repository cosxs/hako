import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { Field, FieldLabel, FieldError } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'

export function SecretField({ id, label, secret, value, error, onChange, action, required, disabled }: {
  id: string
  label: string
  secret: string
  value: string
  error?: string
  onChange: (value: string) => void
  action?: ReactNode
  required?: boolean
  disabled?: boolean
}) {
  const [reveal, setReveal] = useState(false)
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>
        {label}
        {required && <span aria-hidden="true" className="text-destructive">*</span>}
      </FieldLabel>
      <InputGroup>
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
      {error && <FieldError id={id + '-error'}>{error}</FieldError>}
    </Field>
  )
}
