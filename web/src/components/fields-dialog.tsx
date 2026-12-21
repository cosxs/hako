import { useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { FieldRow } from '@/pages/rules/form'

type EditorProps<T> = {
  id: string
  label: string
  value: T
  onChange: (value: T) => void
  validate: (value: T) => Record<string, string>
  children: (fields: { value: T; onChange: (value: T) => void; errors?: Record<string, string> }) => ReactNode
  compact?: boolean
}

type RowProps<T> = Omit<EditorProps<T>, 'value'> & { value: T | null; invalid: boolean; option?: string }

export function FieldsDialogRow<T extends object>({ id, value, invalid, option, label, ...props }: RowProps<T>) {
  return (
    <FieldRow label={label} htmlFor={id} wide>
      {value ? (
        <div className="flex items-center justify-end gap-2">
          {invalid && <span role="alert" className="text-xs text-destructive">请检查{label}</span>}
          <FieldsDialog id={id} label={label} value={value} {...props} />
        </div>
      ) : (
        <p role="alert" className="text-destructive">{label}格式错误，请检查配置文件中的 {option}。</p>
      )}
    </FieldRow>
  )
}

// A draft is committed to the parent form only on Done. The parent still
// owns Save, so cancelling the dialog never writes to the router.
export function FieldsDialog<T extends object>({ id, value, onChange, label, validate, children, compact }: EditorProps<T>) {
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
      <DialogTrigger id={id} render={<Button type="button" variant="outline" size="sm" className="bg-background" />}>
        配置…
      </DialogTrigger>
      <DialogContent showCloseButton={false} className={cn(
        'flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0',
        compact ? 'sm:max-w-[560px]' : 'sm:max-w-[960px]',
      )}>
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <DialogDescription className="sr-only">点击完成后，回到页面保存设置。</DialogDescription>
        <form
          noValidate
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            setTried(true)
            if (!draft || Object.keys(validate(draft)).length) return
            onChange(draft)
            setDraft(null)
          }}
        >
          <div className="@container min-h-0 overflow-y-auto px-6 py-5">
            {draft && children({ value: draft, onChange: setDraft, errors })}
          </div>
          <DialogFooter className="flex-row justify-end border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit">完成</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
