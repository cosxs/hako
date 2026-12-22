import { MinusIcon, PlusIcon } from 'lucide-react'
import { useState, type KeyboardEvent, type ReactNode } from 'react'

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
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { ConfigSection } from '@/lib/config'
import { cn } from '@/lib/utils'

// words joined as Chinese text has them: a space before a Latin one
function joined(before: string, word: string) {
  return /^[A-Za-z0-9]/.test(word) ? `${before} ${word}` : `${before}${word}`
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
