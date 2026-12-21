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

export type GroupOptions = Record<string, string | string[]>
type GroupResult = { changed: boolean; reloaded?: boolean }

export async function groupAction(action: 'save' | 'delete' | 'update', profile: string, name: string, values?: GroupOptions): Promise<GroupResult> {
  const response = await call<GroupResult & { result: boolean; error?: string }>(
    'luci.hako', `group_${action}`, { profile, name, values: JSON.stringify(values ?? {}) },
  )
  if (!response.result) throw new Error(response.error || '策略组操作失败')
  return response
}
