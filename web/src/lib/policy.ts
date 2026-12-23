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

export const ENDPOINT_TYPES = { wireguard: 'WireGuard', tailscale: 'Tailscale' }
export type EndpointType = keyof typeof ENDPOINT_TYPES

export type OutboundItem = Item<'outbound'>
export type EndpointItem = Item<'endpoint'>
export type EndpointReference = EndpointItem & { subscriptionId?: string }
export type Destination = OutboundItem | EndpointReference

export function isGroup(item: Item) {
  return item.kind === 'outbound' && Object.hasOwn(GROUP_TYPES, text(item.value.type))
}

// The group remains editable when its only source is paused, but cannot
// be a runtime destination until at least one member is available.
export function activeOutbound(item: Destination, state?: GroupState) {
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
  endpoints: EndpointItem[]
  endpointRefs: EndpointReference[]
  destinations: Destination[]
  globalGroup: string | null
}

export function profileFrom(source: Source): Profile {
  const outbounds = itemsOf(source, 'outbound')
  const endpoints = itemsOf(source, 'endpoint')
  // Only local items are editable. Subscriptions supply tag-only choices
  // for other forms, with no credentials or writable native item IDs.
  const endpointRefs: EndpointReference[] = [...endpoints]
  for (const { tag, type, source: subscriptionId } of source.subscription_endpoints ?? []) {
    endpointRefs.push({ kind: 'endpoint', id: '@subscription/' + tag, subscriptionId,
      value: { type, tag }, extra: { enabled: true } })
  }
  const global = itemsOf(source, 'route_rule').find(item => text(item.value.clash_mode).toLowerCase() === 'global')
  const mode = source.mode || first(source, 'clash_api')?.value.default_mode || ''
  return {
    ...source, mode, outbounds, endpoints, endpointRefs,
    destinations: [...outbounds, ...endpointRefs],
    globalGroup: global?.value.outbound ? outbounds.find(item => item.value.tag === global.value.outbound)?.id ?? null : null,
  }
}

// Routing preferred_by names endpoints. DNS preferred_by names resolvers.
export function endpointChoices(profile: Profile, type?: EndpointType): Record<string, string> {
  const pairs = profile.endpointRefs.flatMap(({ value, extra }) => {
    if (!extra.enabled || !value.tag || !Object.hasOwn(ENDPOINT_TYPES, value.type) || (type && value.type !== type)) return []
    return [[value.tag, value.tag]]
  })
  return Object.fromEntries(pairs)
}

export const profileQuery = queryOptions({
  queryKey: ['hako', 'profile'],
  queryFn: async () => profileFrom(await readSource()),
  // Invalidate after a mutation. An unrelated focus change must not reset a draft.
  refetchOnWindowFocus: false,
})
