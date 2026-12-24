import { LockKeyholeIcon, PlusIcon } from 'lucide-react'
import { useState, type ReactNode, type ComponentProps } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
  const content = (
    <>
      <CardHeader>
        <CardTitle className="truncate" title={name}>{name}</CardTitle>
        <CardDescription className="truncate">{caption}</CardDescription>
        {status && <CardAction>{status}</CardAction>}
      </CardHeader>
      <CardContent className="mt-auto">
        <div className="flex items-center gap-1.5">{foot}</div>
      </CardContent>
    </>
  )
  if (!children) return <Card>{content}</Card>

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        nativeButton={false}
        render={<Card />}
        onContextMenu={(event) => { event.preventDefault(); setOpen(true) }}
        className="cursor-pointer hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {content}
      </DropdownMenuTrigger>
      <DropdownMenuContent>{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AddTile({ label, onClick, showLabel }: { label: string; onClick?: () => void; showLabel?: boolean }) {
  return (
    <Button
      type="button"
      variant="outline"
      disabled={!onClick}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="h-auto min-h-26"
    >
      <PlusIcon />
      {showLabel && label}
    </Button>
  )
}
