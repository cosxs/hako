import { ExternalLinkIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { useState, type KeyboardEvent, type ReactNode } from 'react'

import { ChoiceSelect } from '@/components/choice-select'
import { ListInput } from '@/components/list-input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { joined } from '@/lib/core'
import type { ConfigSection } from '@/lib/config'
import { cn } from '@/lib/utils'

// the controls of the core settings, on the muted cards of their rows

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

export function TextInput({
  id,
  value,
  invalid,
  mono,
  type,
  placeholder,
  describedBy,
  onChange,
}: {
  id: string
  value: string
  invalid?: boolean
  mono?: boolean
  type?: string
  placeholder?: string
  describedBy?: string
  onChange: (value: string) => void
}) {
  return (
    <Input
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

export function OptionField({
  id, label, value, onChange, invalid, error, choices, clearLabel, unit, placeholder, width, itemLabel = '来源', multiline = false, inputType,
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
  width: string
  itemLabel?: string
  multiline?: boolean
  inputType?: 'number' | 'text' | 'password'
}) {
  return (
    <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
      <FieldLabel htmlFor={id} className={cn('min-w-0 font-mono text-[13px] [overflow-wrap:anywhere]', (Array.isArray(value) || multiline) && '@sm:h-9 @sm:self-start')}>
        {label}
      </FieldLabel>
      {typeof value === 'boolean' ? (
        <Switch id={id} checked={value} onCheckedChange={onChange} />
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
            <ChoiceSelect id={id} items={choices} value={value} invalid={invalid} clearLabel={clearLabel} onChange={onChange} />
          ) : unit ? (
            <UnitInput id={id} unit={unit} numeric={inputType === 'number'} value={value} invalid={invalid} onChange={onChange} />
          ) : (
            <TextInput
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

// sections of a type in a table, as the rule sets are: a click selects one,
// a double click opens it; + adds one and − deletes the one selected
export function SectionTable({
  label,
  columns,
  sections,
  cells,
  busy,
  onOpen,
  onDelete,
}: {
  label: string
  columns: string[]
  sections: ConfigSection[]
  cells: (section: ConfigSection) => ReactNode[]
  busy?: boolean
  onOpen: (section: ConfigSection | null) => void
  onDelete?: (section: ConfigSection) => void
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const selectedSection = sections.find((section) => section['.name'] === selected) ?? null

  const keyDown = (event: KeyboardEvent, section: ConfigSection) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      onOpen(section)
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      if (!busy) onDelete?.(section)
    }
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border shadow-xs">
      <Table className="table-fixed select-none">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column, index) => (
              <TableHead key={column} className={cn(index === 0 && 'pl-4', index === columns.length - 1 && 'pr-4')}>
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sections.map((section) => {
            const name = section['.name']
            return (
              <TableRow
                key={name}
                tabIndex={0}
                data-state={selected === name ? 'selected' : undefined}
                className="cursor-default"
                onClick={() => setSelected(name)}
                onDoubleClick={() => onOpen(section)}
                onKeyDown={(event) => keyDown(event, section)}
              >
                {cells(section).map((cell, index) => (
                  <TableCell key={index} className={cn('truncate font-mono text-[13px]', index === 0 && 'pl-4', index === columns.length - 1 && 'pr-4')}>
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            )
          })}
          {!sections.length && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="h-20 text-center text-muted-foreground">
                {joined('还没有', label)}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <div className="flex items-center gap-1 border-t bg-muted/50 px-3 py-2">
        <Button type="button" variant="outline" size="icon-sm" aria-label={joined('添加', label)} disabled={busy} onClick={() => onOpen(null)}>
          <PlusIcon />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={joined('删除选中的', label)}
          disabled={busy || !selectedSection || !onDelete}
          onClick={() => selectedSection && onDelete?.(selectedSection)}
        >
          <MinusIcon />
        </Button>
      </div>
    </div>
  )
}

// a section deleted; one still used is not, and the dialog says where
export function DeleteSectionDialog({
  kind,
  name,
  users,
  open,
  pending,
  onDelete,
  onOpenChange,
}: {
  kind: string
  name: string
  users: string[]
  open: boolean
  pending: boolean
  onDelete: () => void
  onOpenChange: (open: boolean) => void
}) {
  const blocked = users.length > 0
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{blocked ? `${joined('不能删除', kind)}「${name}」` : `${joined('删除', kind)}「${name}」？`}</AlertDialogTitle>
          <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
            <p>{blocked ? '下面这些仍在使用它，请先改掉。' : '这一步不能撤销。'}</p>
            {blocked && (
              <ul className="list-disc pl-5 break-all text-foreground">
                {users.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{blocked ? '知道了' : '取消'}</AlertDialogCancel>
          {!blocked && (
            <AlertDialogAction variant="destructive" disabled={pending} onClick={onDelete}>
              {pending && <Spinner />}
              删除
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
