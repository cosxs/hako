import { CopyIcon, MinusIcon, PencilIcon, PlusIcon } from 'lucide-react'
import type { ReactElement } from 'react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { actionLabel } from '@/components/tables/selection'

type Props = {
  label: string
  busy?: boolean
  add?: (() => void) | ReactElement
  remove?: (() => void) | null
  edit?: (() => void) | null
  copy?: (() => void) | null
}

// Omit an action when unsupported. A null handler keeps it visible but
// disabled while there is no usable selection.
export function TableActions({ label, busy, add, remove, edit, copy }: Props) {
  const button = (
    <Button type="button" variant="outline" size="icon-sm" aria-label={actionLabel('添加', label)}
      disabled={busy} onClick={typeof add === 'function' ? add : undefined}>
      <PlusIcon />
    </Button>
  )
  return (
    <div className="flex items-center gap-1 border-t pt-3">
      {add && (typeof add === 'function' ? button : (
        <DropdownMenu>
          <DropdownMenuTrigger render={button} />
          <DropdownMenuContent align="start"><DropdownMenuGroup>{add}</DropdownMenuGroup></DropdownMenuContent>
        </DropdownMenu>
      ))}
      {remove !== undefined && (
        <Button type="button" variant="outline" size="icon-sm" aria-label={actionLabel('删除选中的', label)}
          disabled={busy || !remove} onClick={remove ?? undefined}><MinusIcon /></Button>
      )}
      {edit !== undefined && (
        <Button type="button" variant="outline" size="icon-sm" aria-label={actionLabel('编辑选中的', label)}
          disabled={busy || !edit} onClick={edit ?? undefined}><PencilIcon /></Button>
      )}
      {copy !== undefined && (
        <Button type="button" variant="outline" size="icon-sm" aria-label={actionLabel('复制选中的', label)}
          disabled={busy || !copy} onClick={copy ?? undefined}><CopyIcon /></Button>
      )}
    </div>
  )
}
