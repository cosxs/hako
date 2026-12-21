import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'

import { profileQuery } from '@/lib/policy'
import { ModeSwitch } from '@/pages/policy/mode-switch'
import { preloadDialogs } from '@/pages/policy/dialog-loaders'
import { PolicyRuntimeProvider } from '@/pages/policy/runtime'
import { GroupsSection, NodesSection } from '@/pages/policy/sections'

// the outbound mode, then the nodes and groups as tiles; a
// tile opens its menu
export function PolicyPage() {
  const profile = useQuery(profileQuery)
  const error = profile.error?.message

  // once for each failure, not again at each refetch failing as well
  useEffect(() => {
    if (error) toast.error(`读取配置失败：${error}`, { id: 'policy-error' })
  }, [error])

  // the dialogs come after the page, in the background
  useEffect(preloadDialogs, [])

  return (
    <PolicyRuntimeProvider>
      <ModeSwitch />
      <div className="flex flex-col gap-9">
        <NodesSection profile={profile.data} />
        <GroupsSection profile={profile.data} />
      </div>
    </PolicyRuntimeProvider>
  )
}
