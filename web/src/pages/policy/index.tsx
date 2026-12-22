import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'

import { ModeSwitch } from '@/components/mode-switch'
import { groupStateQuery } from '@/lib/groups'
import { profileQuery } from '@/lib/policy'
import { preloadDialogs } from '@/pages/policy/dialog-loaders'
import { GroupsSection } from '@/pages/policy/groups'
import { NodesSection } from '@/pages/policy/nodes'
import { PolicyRuntimeProvider } from '@/pages/policy/runtime/provider'

// the outbound mode, then the nodes and groups as tiles; a
// tile opens its menu
export function PolicyPage() {
  const profile = useQuery(profileQuery)
  const state = useQuery(groupStateQuery(profile.data?.name ?? ''))
  const error = profile.error?.message

  // once for each failure, not again at each refetch failing as well
  useEffect(() => {
    if (error) toast.error(`读取配置失败：${error}`, { id: 'policy-error' })
  }, [error])

  // the dialogs come after the page, in the background
  useEffect(preloadDialogs, [])

  return (
    <PolicyRuntimeProvider key={profile.data?.name}>
      <ModeSwitch />
      <div className="flex flex-col gap-9">
        <NodesSection profile={profile.data} state={state.data} />
        <GroupsSection profile={profile.data} state={state.data} error={state.error} />
      </div>
    </PolicyRuntimeProvider>
  )
}
