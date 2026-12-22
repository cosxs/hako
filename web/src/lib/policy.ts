import { queryOptions } from '@tanstack/react-query'

import { first, itemsOf, list, readSource, text, type Item, type Source } from '@/lib/config'
import type { GroupState } from '@/lib/groups'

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

// The group remains editable when its only source is paused, but cannot
// be a runtime destination until at least one member is available.
export function activeOutbound(item: OutboundItem, state?: GroupState) {
  if (!item.extra.enabled) return false
  const { subscription, members } = item.extra
  if (!subscription?.policy_path) return true
  if (state) return Object.hasOwn(state.members, item.id)
  return subscription.enabled || !!list(item.value.outbounds).length ||
    !!members?.include_other_group.length || !!members?.include_all_proxies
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
