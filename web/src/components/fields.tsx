import { ExternalLinkIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

import { ChoiceSelect } from '@/components/choice-select'
import { ListInput } from '@/components/list-input'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

export function FieldSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <FieldSet className="min-w-0">
      <FieldLegend className="w-full">
        <span className="flex items-center justify-between gap-2">
          {title}
          {action}
        </span>
      </FieldLegend>
      <FieldGroup>{children}</FieldGroup>
    </FieldSet>
  )
}

export function FieldPair({ children }: { children: ReactNode }) {
  return (
    <div className="grid items-center gap-7 *:min-w-0 @min-[44rem]:grid-cols-2">
      {children}
    </div>
  )
}

export function FieldRow({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <Field orientation={htmlFor ? 'vertical' : 'horizontal'}>
      {htmlFor ? <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel> : <FieldTitle>{label}</FieldTitle>}
      {children}
    </Field>
  )
}

export function SwitchRow({
  id,
  label,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string
  label: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <Field orientation="horizontal" data-disabled={disabled}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </Field>
  )
}

export function SingBoxDocs({ page }: { page: string }) {
  return (
    <a
      href={`https://sing-box.sagernet.org/zh-Hans/docs/configuration/${page}/`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"
    >
      官方文档 <ExternalLinkIcon className="size-3" aria-hidden="true" />
    </a>
  )
}

type TextInputProps = Pick<ComponentProps<'input'>, 'inputMode' | 'autoComplete' | 'spellCheck' | 'required' | 'disabled'>

export function TextInput({
  id,
  value,
  invalid,
  type,
  placeholder,
  describedBy,
  inputProps,
  onChange,
}: {
  id: string
  value: string
  invalid?: boolean
  type?: string
  placeholder?: string
  describedBy?: string
  inputProps?: TextInputProps
  onChange: (value: string) => void
}) {
  return (
    <Input
      {...inputProps}
      id={id}
      type={type}
      placeholder={placeholder}
      aria-describedby={describedBy}
      value={value}
      aria-invalid={invalid}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

export function UnitInput({
  id,
  value,
  unit,
  numeric,
  invalid,
  onChange,
}: {
  id: string
  value: string
  unit: string
  numeric?: boolean
  invalid?: boolean
  onChange: (value: string) => void
}) {
  return (
    <InputGroup>
      <InputGroupInput id={id} type={numeric ? 'number' : 'text'} value={value} aria-invalid={invalid}
        inputMode={numeric ? 'decimal' : undefined} step={numeric ? 'any' : undefined}
        onChange={(event) => onChange(event.target.value)} />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{unit}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

export function OptionField({
  id, label, value, onChange, invalid, error, choices, clearLabel, unit, placeholder,
  itemLabel = '来源', multiline = false, inputType, inputProps, switchDisabled,
}: {
  id: string
  label: string
  value: string | boolean | string[]
  onChange: (value: string | boolean | string[]) => void
  invalid: boolean
  error?: string
  choices?: Record<string, string>
  clearLabel?: string
  unit?: string
  placeholder?: string
  itemLabel?: string
  multiline?: boolean
  inputType?: 'number' | 'text' | 'password'
  inputProps?: TextInputProps
  switchDisabled?: boolean
}) {
  return (
    <Field orientation={typeof value === 'boolean' ? 'horizontal' : 'vertical'} data-invalid={invalid}>
      <FieldLabel htmlFor={id}>
        {label}
        {inputProps?.required && <span aria-hidden="true" className="text-destructive">*</span>}
      </FieldLabel>
      {typeof value === 'boolean' ? (
        <Switch id={id} checked={value} disabled={switchDisabled} onCheckedChange={onChange} />
      ) : Array.isArray(value) ? (
        <ListInput id={id} itemLabel={itemLabel} value={value} invalid={invalid} onChange={onChange} />
      ) : multiline ? (
        <Textarea
          id={id}
          value={value}
          aria-invalid={invalid}
          spellCheck={false}
          className="max-h-48"
          onChange={(event) => onChange(event.target.value)}
        />
      ) : choices ? (
        <ChoiceSelect id={id} items={choices} value={value} invalid={invalid} disabled={inputProps?.disabled} clearLabel={clearLabel} onChange={onChange} />
      ) : unit ? (
        <UnitInput id={id} unit={unit} numeric={inputType === 'number'} value={value} invalid={invalid} onChange={onChange} />
      ) : (
        <TextInput
          inputProps={inputProps}
          id={id}
          type={inputType ?? (label === 'secret' ? 'password' : 'text')}
          describedBy={invalid && error ? `${id}-error` : undefined}
          placeholder={placeholder}
          value={value}
          invalid={invalid}
          onChange={onChange}
        />
      )}
      {invalid && error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  )
}

// the button that saves a tab
export function SaveButton({ pending }: { pending: boolean }) {
  return (
    <div className="flex justify-end">
      <Button type="submit" disabled={pending}>
        {pending && <Spinner />}
        保存
      </Button>
    </div>
  )
}
