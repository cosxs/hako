import { useState, type ReactNode } from 'react'

import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type EditorProps<T> = {
  id: string
  label: string
  compact?: boolean
  value: T
  onChange: (value: T) => void
  validate: (value: T) => Record<string, string>
  children: (fields: { value: T; onChange: (value: T) => void; errors?: Record<string, string> }) => ReactNode
}

type RowProps<T> = EditorProps<T> & { invalid: boolean }

export function FieldsDialogRow<T extends object>({ id, value, invalid, label, ...props }: RowProps<T>) {
  return (
    <Field orientation="horizontal" data-invalid={invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex items-center justify-end gap-2">
        {invalid && <FieldError>请检查{label}</FieldError>}
        <FieldsDialog id={id} label={label} value={value} {...props} />
      </div>
    </Field>
  )
}

// A draft is committed to the parent form only on Done. The parent still
// owns Save, so cancelling the dialog never writes to the router.
export function FieldsDialog<T extends object>({ id, value, onChange, label, compact, validate, children }: EditorProps<T>) {
  const [draft, setDraft] = useState<T | null>(null)
  const [tried, setTried] = useState(false)
  const errors = draft && tried ? validate(draft) : undefined

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        setDraft(open ? value : null)
        setTried(false)
      }}
    >
      <DialogTrigger id={id} render={<Button type="button" variant="outline" />}>
        配置…
      </DialogTrigger>
      <DialogContent className={cn(
        'flex max-h-[calc(100dvh-2rem)] flex-col',
        compact ? 'sm:max-w-xl' : 'sm:max-w-[min(960px,calc(100%-2rem))]',
      )}>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription className="sr-only">点击完成后，回到页面保存设置。</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex min-h-0 flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            setTried(true)
            if (!draft || Object.keys(validate(draft)).length) return
            onChange(draft)
            setDraft(null)
          }}
        >
          <div className="@container min-h-0 overflow-y-auto -mx-4 px-4">
            {draft && children({ value: draft, onChange: setDraft, errors })}
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit">完成</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
