import { CopyIcon, MinusIcon, PencilIcon, PlusIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Sortable, SortableItem, SortableItemHandle } from '@/components/reui/sortable'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { RuleKind } from '@/lib/rules'
import { cn } from '@/lib/utils'

export type RuleTableRow<T> = {
  id: string
  item: T
  enabled: boolean
  cells: string[]
  searchText?: string
}

type Column<T> = { title: string; width?: string; style?: string; render?: (item: T, text: string) => ReactNode }

// The order belongs to the full rule list, never to filtered search results.
export function RuleTable<T>({
  title, rows, columns, selected, search, busy, loading, minWidth, emptyText = '暂无规则', onSelect, onOpen, onAdd, onDelete, onCopy, onToggle, onReorder,
}: {
  title: string
  rows: RuleTableRow<T>[]
  columns: Column<T>[]
  selected: string | null
  search: string
  busy: boolean
  loading?: boolean
  minWidth?: string
  emptyText?: string
  onSelect: (id: string) => void
  onOpen: (item: T) => void
  onAdd: (kind: RuleKind) => void
  onDelete: (item: T) => void
  onCopy?: (item: T) => void
  onToggle: (item: T, enabled: boolean) => void
  onReorder: (ids: string[]) => void
}) {
  const query = search.trim().toLowerCase()
  const shown = query ? rows.filter((row) => [...row.cells, row.searchText].join(' ').toLowerCase().includes(query)) : rows
  const picked = shown.find((row) => row.id === selected)
  const noun = /^[A-Za-z]/.test(title) ? ` ${title}` : title
  return (
    <div className="@container flex min-w-0 flex-col overflow-hidden rounded-xl border shadow-xs">
      <Sortable
        aria-busy={busy}
        className={cn('transition-opacity', busy && 'pointer-events-none opacity-60')}
        value={rows.map((row) => row.id)}
        getItemValue={(id) => id}
        onValueChange={onReorder}
      >
        <Table aria-label={title} className={cn('table-fixed select-none', minWidth)}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-11 pl-4"><span className="sr-only">启用</span></TableHead>
              {columns.map((col) => <TableHead key={col.title} className={col.width}>{col.title}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? Array.from({ length: 6 }, (_, index) => (
              <TableRow key={index}><TableCell colSpan={columns.length + 1} className="px-4"><Skeleton className="h-5 w-full" /></TableCell></TableRow>
            )) : !shown.length ? (
              <TableRow><TableCell colSpan={columns.length + 1} className="h-20 text-center text-muted-foreground">
                {query ? '没有匹配的规则' : emptyText}
              </TableCell></TableRow>
            ) : shown.map(({ id, enabled, item, cells }) => (
              <SortableItem
                key={id}
                value={id}
                disabled={!!query || busy}
                render={<SortableItemHandle render={<TableRow />} cursor={false} />}
                data-state={selected === id ? 'selected' : undefined}
                tabIndex={0}
                className={cn('cursor-default bg-background data-disabled:opacity-100', !enabled && 'text-muted-foreground')}
                onClick={() => onSelect(id)}
                onDoubleClick={() => onOpen(item)}
                onKeyDown={(event) => {
                  if (!busy && (event.key === 'Delete' || event.key === 'Backspace')) {
                    event.preventDefault()
                    onDelete(item)
                  }
                }}
              >
                <TableCell className="pl-4">
                  <Checkbox checked={enabled} disabled={busy} aria-label={`启用${noun} ${cells.slice(0, 2).join(' ')}`}
                    onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
                    onCheckedChange={(checked) => onToggle(item, !!checked)} />
                </TableCell>
                {columns.map((col, i) => (
                  <TableCell key={col.title} title={cells[i]} className={cn('truncate', col.style)}>
                    {col.render ? col.render(item, cells[i]) : cells[i]}
                  </TableCell>
                ))}
              </SortableItem>
            ))}
          </TableBody>
        </Table>
      </Sortable>
      <div className="flex items-center gap-1 border-t bg-muted/50 px-3 py-2">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon-sm" aria-label={`添加${noun}`} disabled={loading || busy} />}>
            <PlusIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-40">
            <DropdownMenuItem onClick={() => onAdd('standard')}>普通规则</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAdd('logical')}>逻辑规则</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" variant="outline" size="icon-sm" aria-label={`删除选中的${noun}`} disabled={!picked || busy} onClick={() => picked && onDelete(picked.item)}>
          <MinusIcon />
        </Button>
        <Button type="button" variant="outline" size="icon-sm" aria-label={`编辑选中的${noun}`} disabled={!picked || busy} onClick={() => picked && onOpen(picked.item)}>
          <PencilIcon />
        </Button>
        {onCopy && (
          <Button type="button" variant="outline" size="icon-sm" aria-label={`复制选中的${noun}`} disabled={!picked || busy} onClick={() => picked && onCopy(picked.item)}>
            <CopyIcon />
          </Button>
        )}
      </div>
    </div>
  )
}
