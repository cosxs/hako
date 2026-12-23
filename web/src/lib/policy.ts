import type { Profile } from '@/lib/profile'
import { list, text, type Item } from '@/lib/config'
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
export type EndpointReference = EndpointItem & { subscriptionId?: string; peerTags?: string[] }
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

// Routing preferred_by names endpoints. DNS preferred_by names resolvers.
export function endpointChoices(profile: Profile, type?: EndpointType): Record<string, string> {
  const pairs = profile.endpointRefs.flatMap(({ value, extra }) => {
    if (!extra.enabled || !value.tag || !Object.hasOwn(ENDPOINT_TYPES, value.type) || (type && value.type !== type)) return []
    return [[value.tag, value.tag]]
  })
  return Object.fromEntries(pairs)
}
