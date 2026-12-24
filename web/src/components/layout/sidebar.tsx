import { Button } from '@heroui/react/button'
import { Drawer } from '@heroui/react/drawer'
import { useNavigate } from '@tanstack/react-router'

import { PAGES } from '@/app/navigation'
import { cn } from '@/lib/utils'

type SidebarProps = {
  mobile: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  activePath?: string
}

export function Sidebar({ mobile, open, onOpenChange, activePath }: SidebarProps) {
  const navigate = useNavigate()
  const collapsed = !mobile && !open

  const brand = (
    <div className={cn('flex items-center gap-3 text-sm font-semibold', collapsed && 'justify-center')}>
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">H</span>
      {!collapsed && 'Hako'}
    </div>
  )
  const navigation = (
    <nav aria-label="主导航" className="flex flex-col gap-0.5">
      {PAGES.map(({ path, label, icon: Icon }) => {
        const active = path === activePath
        return (
          <Button
            key={path}
            fullWidth
            isIconOnly={collapsed}
            variant={active ? 'tertiary' : 'ghost'}
            aria-label={label}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'transform-none rounded-2xl font-normal transition-none aria-[current=page]:font-medium',
              !collapsed && 'justify-start gap-3 px-3',
            )}
            onPress={() => {
              if (mobile) onOpenChange(false)
              if (!active) void navigate({ to: path })
            }}
          >
            <Icon aria-hidden="true" className={active ? undefined : 'text-muted-foreground'} />
            {!collapsed && label}
          </Button>
        )
      })}
    </nav>
  )

  if (mobile) return (
    <Drawer.Backdrop isOpen={open} onOpenChange={onOpenChange}>
      <Drawer.Content placement="left">
        <Drawer.Dialog aria-label="导航菜单" className="w-72 bg-sidebar p-3 text-sidebar-foreground">
          <Drawer.CloseTrigger aria-label="关闭侧栏" className="top-5 size-8 text-muted-foreground" />
          <Drawer.Header className="px-2 py-3">{brand}</Drawer.Header>
          <Drawer.Body className="text-sidebar-foreground">{navigation}</Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  )

  return (
    <aside className={cn(
      'sticky top-0 flex h-svh shrink-0 flex-col gap-2 overflow-hidden bg-sidebar py-3 text-sidebar-foreground',
      'shadow-[inset_-1px_0_var(--sidebar-border)] motion-safe:[transition:width_200ms]',
      collapsed ? 'w-12 px-1.5' : 'w-60 px-3',
    )}>
      <div className="shrink-0 px-2 py-3">{brand}</div>
      <div className="min-h-0 overflow-x-hidden overflow-y-auto">{navigation}</div>
    </aside>
  )
}
