import { queryOptions } from '@tanstack/react-query'

import { call } from '@/lib/ubus'

type SourceNode = { tag: string; name: string; hidden?: boolean; endpoint?: string }
export type GroupState = {
  members: Record<string, string[]>
  nodes: Record<string, SourceNode[]>
}

export const groupStateQuery = (profile: string) => queryOptions({
  queryKey: ['hako', 'group-state', profile],
  enabled: !!profile,
  queryFn: async () => {
    const state = await call<GroupState & { error?: string }>('luci.hako', 'config_read', { scope: 'groups', profile })
    if (state.error) throw new Error(state.error)
    return state
  },
})
