import { LockKeyholeIcon, PlusIcon } from 'lucide-react'
import { useState, type ReactNode, type ComponentProps } from 'react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'

// a section of the page: its title, an action on the right, and its tiles
export function Section({ title, action, children, grid }: {
  title: string
  action?: ReactNode
  children: ReactNode
  grid?: Pick<ComponentProps<'div'>, 'ref' | 'style'>
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      <div {...grid} className="grid grid-cols-[repeat(auto-fill,minmax(min(210px,100%),1fr))] gap-3">{children}</div>
    </section>
  )
}

export function SectionAction({ children, busy, disabled, onClick }: { children: ReactNode; busy?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Button variant="secondary" size="sm" disabled={disabled || busy} onClick={onClick}>
      {busy && <Spinner />}
      {children}
    </Button>
  )
}

export function TileStatus({ enabled, stopped, pending, managed }: {
  enabled: boolean
  stopped: boolean
  pending: boolean
  managed?: boolean
}) {
  if (pending) return <Spinner className="size-3.5" />
  const state = !enabled ? '已停用' : stopped ? '服务未运行' : '已启用'
  const description = managed ? `${state}，通过本机配置管理` : state
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" title={description}>
      {managed && <LockKeyholeIcon className="size-3.5" aria-hidden="true" />}
      <span className={`size-2 rounded-full ${!enabled ? 'border border-muted-foreground/60' : stopped ? 'bg-warning' : 'bg-success'}`} />
      <span className="sr-only">{description}</span>
    </span>
  )
}

type TileProps = {
  caption: ReactNode
  name: string
  foot: ReactNode
  status?: ReactNode
  children?: ReactNode
}

// Click, right-click and keyboard activation share one menu. A tile without
// actions uses the same layout without exposing an empty menu trigger.
export function Tile({ caption, name, foot, status, children }: TileProps) {
  const [open, setOpen] = useState(false)
  const base = 'flex min-h-26 w-full min-w-0 flex-col gap-0.5 rounded-xl border bg-card px-3.5 py-3 text-left shadow-xs'
  const content = (
    <>
      <span className="flex w-full min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{caption}</span>
        {status}
      </span>
      <span className="max-w-full truncate text-[15px] font-semibold" title={name}>{name}</span>
      <span className="mt-auto flex w-full min-w-0 items-center gap-1.5 text-sm">{foot}</span>
    </>
  )
  if (!children) return <div className={base}>{content}</div>

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        onContextMenu={(event) => { event.preventDefault(); setOpen(true) }}
        render={
          <button
            type="button"
            className={`${base} transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:border-primary data-popup-open:bg-accent`}
          />
        }
      >
        {content}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="w-72">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AddTile({ label, onClick, showLabel }: { label: string; onClick?: () => void; showLabel?: boolean }) {
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex min-h-26 items-center justify-center gap-1.5 rounded-xl border border-dashed text-muted-foreground transition-colors outline-none hover:border-ring hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60"
    >
      <PlusIcon className="size-5" />
      {showLabel && <span className="text-sm">{label}</span>}
    </button>
  )
}
