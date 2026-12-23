import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router'

import { AppShell } from '@/components/layout/app-shell'
import { PAGES } from '@/app/navigation'
import { hasSession, returnPath, toLuci } from '@/api/ubus'

import { Session } from '@/app/session'

const rootRoute = createRootRoute({ component: Session })

// every page needs the session of LuCI: without one the app goes to LuCI,
// and waits there as it does
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ location }) => {
    if (hasSession()) return
    toLuci(location.pathname)
    await new Promise(() => {})
  },
  component: AppShell,
})

// the page the app was sent to LuCI from, else the first one
const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    const path = returnPath()
    throw redirect({ to: PAGES.find((page) => page.path === path)?.path ?? '/activity' })
  },
})

const pageRoutes = PAGES.map(({ path, component }) => createRoute({ getParentRoute: () => appRoute, path, component }))

const routeTree = rootRoute.addChildren([appRoute.addChildren([indexRoute, ...pageRoutes])])

// hash routes: the router's web server has no fallback to index.html, so a
// page reloaded at /hako/#/policy still finds the app
export const router = createRouter({ routeTree, history: createHashHistory() })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
