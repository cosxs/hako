import { queryOptions } from '@tanstack/react-query'

import { call } from '@/lib/ubus'

// the outbounds of the running sing-box, from its clash API
export type Runtime =
  | { available: false; reason: string }
  | {
      available: true
      names: string[]
      groups: Record<string, { type: string; now: string; all: string[] }>
      delays: Record<string, number>
      measuredAt?: Record<string, string>
    }

export const runtimeQuery = queryOptions({
  queryKey: ['hako', 'outbounds'],
  queryFn: () => call<Runtime>('luci.hako', 'outbounds'),
  refetchInterval: 5000,
})

export async function selectOutbound(group: string, outbound: string) {
  const result = await call<{ result: boolean }>('luci.hako', 'select', { group, outbound })
  if (!result.result) throw new Error(`无法切换 ${group} 的出站`)
}

export type DelayTarget = { node: string } | { group: string }

export async function testDelay(target: DelayTarget) {
  const result = await call<{ result: boolean; error?: string; delays?: Record<string, number> }>('luci.hako', 'delay', target)
  if (!result.result) throw new Error(result.error ?? `无法测试 ${'node' in target ? target.node : target.group} 的延迟`)
  return result.delays ?? {}
}
