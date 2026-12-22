import { ExternalLinkIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

import { ChoiceSelect } from '@/components/choice-select'
import { ListInput } from '@/components/list-input'
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export function FieldSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {action}
      </div>
      <div className="divide-y rounded-lg bg-muted px-3.5">{children}</div>
    </section>
  )
}

export function FieldPair({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-x-8 divide-y *:min-w-0 *:py-2 @min-[44rem]:grid-cols-2 @min-[44rem]:divide-y-0">
      {children}
    </div>
  )
}

export function FieldRow({ label, htmlFor, children, wide, responsive }: { label: string; htmlFor?: string; children: ReactNode; wide?: boolean; responsive?: boolean }) {
  return (
    <Field orientation="horizontal" className={cn('items-center gap-4 py-2.5 has-[>[data-slot=field-content]]:items-center', responsive && '@container flex-wrap gap-y-1.5')}>
      <FieldContent className={cn('min-w-0 gap-0.5', responsive && '@max-[27rem]:basis-full')}>
        <FieldLabel htmlFor={htmlFor} className="font-normal">
          {label}
        </FieldLabel>
      </FieldContent>
      <div className={cn('shrink-0', wide ? 'w-2/3' : 'w-[56%]', responsive && '@max-[27rem]:w-full')}>{children}</div>
    </Field>
  )
}

// a field with its label above it, in a small dialog
export function StackedField({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <Field>
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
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
    <Field orientation="horizontal" className="items-center gap-4 py-2.5 has-[>[data-slot=field-content]]:items-center">
      <FieldContent className="min-w-0 gap-0.5">
        <FieldLabel htmlFor={id} className="font-normal">
          {label}
        </FieldLabel>
      </FieldContent>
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
  mono,
  type,
  placeholder,
  describedBy,
  inputProps,
  onChange,
}: {
  id: string
  value: string
  invalid?: boolean
  mono?: boolean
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
      className={cn('bg-background', mono && 'font-mono text-[13px]')}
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
    <InputGroup className="bg-background">
      <InputGroupInput id={id} type={numeric ? 'number' : 'text'} value={value} aria-invalid={invalid}
        inputMode={numeric ? 'decimal' : undefined} step={numeric ? 'any' : undefined}
        onChange={(event) => onChange(event.target.value)} />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{unit}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

export const OPTION_FIELD_WIDTH = 'w-full @min-[20rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5'

export function OptionField({
  id, label, value, onChange, invalid, error, choices, clearLabel, unit, placeholder,
  width = OPTION_FIELD_WIDTH, itemLabel = '来源', multiline = false, inputType, inputProps, switchDisabled,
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
  width?: string
  itemLabel?: string
  multiline?: boolean
  inputType?: 'number' | 'text' | 'password'
  inputProps?: TextInputProps
  switchDisabled?: boolean
}) {
  return (
    <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
      <FieldLabel htmlFor={id} className={cn('min-w-0 font-mono text-[13px] [overflow-wrap:anywhere]', (Array.isArray(value) || multiline) && '@sm:h-9 @sm:self-start')}>
        {label}
        {inputProps?.required && <span aria-hidden="true" className="text-destructive">*</span>}
      </FieldLabel>
      {typeof value === 'boolean' ? (
        <Switch id={id} checked={value} disabled={switchDisabled} onCheckedChange={onChange} />
      ) : (
        <div className={width}>
          {Array.isArray(value) ? (
            <ListInput id={id} itemLabel={itemLabel} value={value} invalid={invalid} onChange={onChange} />
          ) : multiline ? (
            <Textarea
              id={id}
              value={value}
              aria-invalid={invalid}
              spellCheck={false}
              className="max-h-48 bg-background font-mono text-[13px]"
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
              mono={label !== 'secret'}
              describedBy={invalid && error ? `${id}-error` : undefined}
              placeholder={placeholder}
              value={value}
              invalid={invalid}
              onChange={onChange}
            />
          )}
          {invalid && error && <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
      )}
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
