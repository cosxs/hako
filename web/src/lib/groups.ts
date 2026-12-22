import { queryOptions } from '@tanstack/react-query'

import { call } from '@/lib/ubus'

type SourceNode = { tag: string; name: string }
export type GroupState = {
  members: Record<string, string[]>
  nodes: Record<string, SourceNode[]>
}

export const groupStateQuery = (profile: string) => queryOptions({
  queryKey: ['hako', 'group-state', profile],
  enabled: !!profile,
  queryFn: async () => {
    const state = await call<GroupState & { error?: string }>('luci.hako', 'group_state')
    if (state.error) throw new Error(state.error)
    return state
  },
})

export async function updateGroup(profile: string, name: string) {
  const response = await call<{ result: boolean; changed: boolean; error?: string }>(
    'luci.hako', 'group_update', { profile, name },
  )
  if (!response.result) throw new Error(response.error || '策略组更新失败')
  return response
}
