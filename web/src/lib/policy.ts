import { queryOptions } from '@tanstack/react-query'

import { first, itemsOf, readSource, text, type Item, type Source } from '@/lib/config'
import { call } from '@/lib/ubus'

// what the policy page shows: the groups and nodes of the profile in use,
// and the outbounds of the running sing-box

export const GROUP_TYPES: Record<string, string> = {
  selector: '手动选择',
  urltest: '自动测速',
}

// the protocols the dialog of a node has fields for
export const NODE_PROTOCOLS: Record<string, string> = {
  shadowsocks: 'Shadowsocks',
  vmess: 'VMess',
  vless: 'VLESS',
  trojan: 'Trojan',
  hysteria2: 'Hysteria2',
  tuic: 'TUIC',
  anytls: 'AnyTLS',
  naive: 'NaiveProxy',
  snell: 'Snell',
  ssh: 'SSH',
  socks: 'SOCKS',
  http: 'HTTP',
}

export const NODE_TYPES: Record<string, string> = { ...NODE_PROTOCOLS, direct: 'Direct' }

export type OutboundItem = Item<'outbound'>

export function isGroup(item: Item) {
  return item.kind === 'outbound' && Object.hasOwn(GROUP_TYPES, text(item.value.type))
}

export function label(item: Item) {
  return text(item.value.tag) || item.id
}

export type Profile = Source & {
  outbounds: OutboundItem[]
  globalGroup: string | null
}

export function profileFrom(source: Source): Profile {
  const outbounds = itemsOf(source, 'outbound')
  const global = itemsOf(source, 'route_rule').find(item => text(item.value.clash_mode).toLowerCase() === 'global')
  const mode = source.mode || first(source, 'clash_api')?.value.default_mode || ''
  return {
    ...source, mode, outbounds,
    globalGroup: global?.value.outbound ? outbounds.find(item => item.value.tag === global.value.outbound)?.id ?? null : null,
  }
}

export const profileQuery = queryOptions({
  queryKey: ['hako', 'profile'],
  queryFn: async () => profileFrom(await readSource()),
  // Invalidate after a mutation. An unrelated focus change must not reset a draft.
  refetchOnWindowFocus: false,
})

// the outbounds of the running sing-box, from its clash API
export type Runtime =
  | { available: false; reason: string }
  | {
      available: true
      names: string[]
      groups: Record<string, { type: string; now: string; all: string[] }>
      delays: Record<string, number>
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

// when a subscription was last updated, as a time ago
export function ago(time: number) {
  const seconds = Math.max(0, Date.now() / 1000 - time)
  if (seconds < 60) return '刚刚'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return `${Math.floor(seconds / 86400)} 天前`
}
