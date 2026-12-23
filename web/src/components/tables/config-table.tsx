import { useMemo, useState, type ReactElement, type ReactNode } from 'react'

import { useWindowRows } from '@/hooks/use-window-rows'

import { Sortable, SortableItem, SortableItemHandle } from '@/components/reui/sortable'
import { TableActions } from '@/components/tables/actions'
import { actionLabel, rowActions } from '@/components/tables/selection'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

type ConfigRow<T> = {
  id: string
  item: T
  enabled: boolean
  cells: string[]
  searchText?: string
  readOnly?: boolean
  toggleDisabledReason?: string
}

type Column<T> = { title: string; width?: string; style?: string; render?: (item: T, text: string) => ReactNode }

export type ConfigTableProps<T> = {
  title: string
  rows: ConfigRow<T>[]
  columns: Column<T>[]
  selected: string | null
  search: string
  busy: boolean
  loading?: boolean
  minWidth?: string
  emptyText?: string
  onSelect: (id: string) => void
  onOpen: (item: T) => void
  add?: (() => void) | ReactElement
  onDelete?: (item: T) => void
  onCopy?: (item: T) => void
  onToggle: (item: T, enabled: boolean) => void
  onReorder?: (ids: string[]) => void
}

const identity = (id: string) => id

function Spacer({ pixels, columns }: { pixels: number; columns: number }) {
  if (!pixels) return null
  return <tr aria-hidden="true"><td colSpan={columns} style={{ height: pixels, padding: 0, border: 0 }} /></tr>
}

export function ConfigTable<T>({
  title, rows, columns, selected, search, busy, loading, minWidth, emptyText, onSelect, onOpen, add, onDelete, onCopy, onToggle, onReorder,
}: ConfigTableProps<T>) {
  const query = search.trim().toLowerCase()
  const index = useMemo(() => rows.map(row => [...row.cells, row.searchText].join(' ').toLowerCase()), [rows])
  const shown = useMemo(() => query ? rows.filter((_, i) => index[i].includes(query)) : rows, [query, rows, index])
  const [dragging, setDragging] = useState<string | null>(null)
  const sortable = onReorder && !query
  const { ref: bodyRef, start, end, before, after } = useWindowRows<HTMLTableSectionElement>(
    shown.length, sortable ? 'sort' : 'table', dragging ? shown.findIndex(row => row.id === dragging) : -1,
  )
  const visible = useMemo(() => shown.slice(start, end), [shown, start, end])
  const ids = useMemo(() => visible.map(row => row.id), [visible])
  // Never act on a selection hidden by a search, even while the list refreshes.
  const picked = !busy && !loading ? shown.find((row) => row.id === selected && !row.readOnly) : undefined
  const noun = actionLabel('', title)
  const table = (
    <Table aria-label={title} aria-rowcount={shown.length + 1} className={cn('table-fixed select-none', minWidth)}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-11 pl-4"><span className="sr-only">启用</span></TableHead>
          {columns.map((col) => <TableHead key={col.title} className={col.width}>{col.title}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody ref={bodyRef}>
        <Spacer pixels={before} columns={columns.length + 1} />
        {loading ? Array.from({ length: 6 }, (_, index) => (
          <TableRow key={index}><TableCell colSpan={columns.length + 1} className="px-4"><Skeleton className="h-5 w-full" /></TableCell></TableRow>
        )) : !shown.length ? (
          <TableRow><TableCell colSpan={columns.length + 1} className="h-20 text-center text-muted-foreground">
            {query ? `没有匹配的${noun}` : emptyText ?? `暂无${noun}`}
          </TableCell></TableRow>
        ) : visible.map(({ id, enabled, item, cells, readOnly, toggleDisabledReason }, i) => {
          const editable = !busy && !readOnly
          const rowProps = {
            ...rowActions(id, selected, onSelect, editable ? () => onOpen(item) : undefined,
              editable && onDelete ? () => onDelete(item) : undefined, !!sortable),
            'aria-rowindex': start + i + 2,
            className: 'cursor-default bg-background data-disabled:opacity-100',
          }
          const content = (
            <>
              <TableCell className="pl-4" title={toggleDisabledReason}>
                <Checkbox checked={enabled} disabled={busy || readOnly || !!toggleDisabledReason} aria-label={`启用${noun} ${cells.slice(0, 2).join(' ')}`}
                  onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
                  onCheckedChange={(checked) => onToggle(item, !!checked)} />
              </TableCell>
              {columns.map((col, i) => (
                <TableCell key={col.title} title={cells[i]} className={cn('truncate', col.style)}>
                  {col.render ? col.render(item, cells[i]) : cells[i]}
                </TableCell>
              ))}
            </>
          )
          return sortable ? (
            <SortableItem key={id} value={id} disabled={busy}
              render={<SortableItemHandle render={<TableRow />} cursor={false} />} {...rowProps}>
              {content}
            </SortableItem>
          ) : <TableRow key={id} {...rowProps}>{content}</TableRow>
        })}
        <Spacer pixels={after} columns={columns.length + 1} />
      </TableBody>
    </Table>
  )

  return (
    <div className="@container flex min-w-0 flex-col overflow-hidden rounded-xl border shadow-xs">
      {onReorder && !query ? (
        <Sortable aria-busy={busy} className={cn('transition-opacity', busy && 'pointer-events-none opacity-60')}
          value={ids} getItemValue={identity}
          onDragStart={({ active }) => setDragging(String(active.id))}
          onDragCancel={() => setDragging(null)}
          onDragEnd={() => setDragging(null)}
          onValueChange={ordered => {
            // dnd-kit knows the mounted rows. The editor always submits the
            // complete order, including every off-screen item.
            const all = rows.map(row => row.id)
            all.splice(start, ids.length, ...ordered)
            onReorder(all)
          }}>
          {table}
        </Sortable>
      ) : (
        <div aria-busy={busy} className={cn('transition-opacity', busy && 'pointer-events-none opacity-60')}>{table}</div>
      )}
      <TableActions
        label={title}
        busy={loading || busy}
        add={add}
        remove={onDelete && (picked ? () => onDelete(picked.item) : null)}
        edit={picked ? () => onOpen(picked.item) : null}
        copy={onCopy && (picked ? () => onCopy(picked.item) : null)}
      />
    </div>
  )
}
