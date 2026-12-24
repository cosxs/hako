import { Button } from '@heroui/react/button'
import { useQuery } from '@tanstack/react-query'
import { Outlet, useLocation } from '@tanstack/react-router'
import { PanelLeftIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { applying, statusQuery } from '@/api/runtime'
import { PAGES } from '@/app/navigation'
import { Sidebar } from '@/components/layout/sidebar'

const mobileScreen = window.matchMedia('(width < 48rem)')

export function AppShell() {
  // Pages share this timer and subscribe to the status they display.
  useQuery({
    ...statusQuery,
    notifyOnChangeProps: [],
    refetchInterval: ({ state }) => state.data?.core?.installing ? 2000 : applying(state.data) && !state.error ? 600 : 5000,
  })
  const pathname = useLocation({ select: location => location.pathname })
  const page = PAGES.find(item => pathname.startsWith(item.path))
  const [mobile, setMobile] = useState(mobileScreen.matches)
  const [open, setOpen] = useState(!mobile)

  useEffect(() => {
    document.title = page ? `${page.label} · Hako` : 'Hako'
  }, [page])

  useEffect(() => {
    function resize() {
      setMobile(mobileScreen.matches)
      setOpen(!mobileScreen.matches)
    }
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'b') {
        event.preventDefault()
        setOpen(value => !value)
      }
    }
    mobileScreen.addEventListener('change', resize)
    window.addEventListener('keydown', shortcut)
    return () => {
      mobileScreen.removeEventListener('change', resize)
      window.removeEventListener('keydown', shortcut)
    }
  }, [])

  return (
    <div className="flex min-h-svh">
      <Sidebar mobile={mobile} open={open} onOpenChange={setOpen} activePath={page?.path} />
      <main className="min-w-0 flex-1">
        <header className="flex h-16 items-center gap-3 px-3 md:px-4">
          <Button isIconOnly variant="ghost" aria-label={open ? '收起侧栏' : '展开侧栏'} aria-expanded={open}
            aria-haspopup={mobile ? 'dialog' : undefined} onPress={() => setOpen(!open)}>
            <PanelLeftIcon />
          </Button>
          {page && (
            <h1 className="flex items-center gap-2 text-sm font-medium">
              <page.icon className="size-4" aria-hidden="true" />
              {page.label}
            </h1>
          )}
        </header>
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 p-4 md:p-6">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
