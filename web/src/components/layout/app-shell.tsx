import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import { useEffect } from 'react'

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { applying, statusQuery } from '@/api/runtime'
import { PAGES } from '@/app/navigation'

export function AppShell() {
  // Pages share this timer and subscribe to the status they display.
  useQuery({
    ...statusQuery,
    notifyOnChangeProps: [],
    refetchInterval: ({ state }) => state.data?.core?.installing ? 2000 : applying(state.data) && !state.error ? 600 : 5000,
  })
  const { pathname } = useLocation()
  const page = PAGES.find((item) => pathname.startsWith(item.path))

  useEffect(() => {
    document.title = page ? `${page.label} · Hako` : 'Hako'
  }, [page])

  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader>
          <div className="px-2 py-1.5 text-base font-semibold">Hako</div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {PAGES.map((item) => (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton isActive={item === page} render={<Link to={item.path} />}>
                      <item.icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="flex h-12 items-center gap-2 px-4 md:hidden">
          <SidebarTrigger />
        </header>
        <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 p-4 md:p-6">
          {page && <h1 className="text-2xl font-semibold">{page.label}</h1>}
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
