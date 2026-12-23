import { Outlet, useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'

import { onSessionExpired, toLuci } from '@/api/ubus'

// a session that is no longer accepted sends the app to LuCI to log in,
// back to the page it was on after
export function Session() {
  const router = useRouter()
  useEffect(() => onSessionExpired(() => toLuci(router.state.location.pathname)), [router])
  return <Outlet />
}
