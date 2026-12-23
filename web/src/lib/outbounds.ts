import { isObject } from '@/lib/client-fields'
import type { GroupState } from '@/lib/groups'
import { isGroup, label, type Destination, type OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { routeMatches } from '@/lib/rule-matches'
import { ruleTree } from '@/lib/rule-references'

// Native references always name tags. Only edits and subscription caches use IDs.
export function findOutbound(profile: Profile, ref: string) {
  return profile.destinations.find(item => label(item) === ref)
}

function refers(value: unknown, section: Destination) {
  return (Array.isArray(value) ? value : [value]).some(v => (isObject(v) ? v.tag : v) === label(section))
}

// the groups that contain a group, directly or through others, as the
// generator finds them: a group contains those it lists, and Global takes
// every group not hidden. One of them listed by the group makes a loop
export function groupContainers(profile: Profile, name: string | null) {
  const groups = profile.outbounds.filter(isGroup)
  const contains = (group: OutboundItem, member: OutboundItem) =>
    group !== member && (refers(group.value.outbounds, member) || refers(group.extra.members?.include_other_group, member) || (group.id === 'global' && !member.extra.hidden))
  const containers = new Set<OutboundItem>()
  const self = groups.find((group) => group.id === name)
  if (!self) return new Set<string>()

  for (let grown = true; grown;) {
    grown = false
    for (const group of groups)
      if (group !== self && !containers.has(group) && [self, ...containers].some((member) => contains(group, member))) {
        containers.add(group)
        grown = true
      }
  }
  return new Set(Array.from(containers, group => group.id))
}

// what uses an outbound: the groups that list it or default to it, which
// deleting it leaves without it, and the rest by where it is, which keep it
// from being deleted: a rule or anything connecting through it would go
// elsewhere unnoticed
export function outboundUsers(profile: Profile, section: Destination) {
  const groups = profile.outbounds.filter(
    (group) => isGroup(group) && group !== section && (refers(group.value.outbounds, section) || refers(group.extra.members?.include_other_group, section) || refers(group.value.default, section)),
  )
  const blockers: string[] = []

  const names: Record<string, string> = { dns_server: 'DNS 服务器', ntp: 'NTP', http_client: 'HTTP 客户端', outbound: '节点', endpoint: '端点' }
  for (const other of profile.items) {
    if (other.kind === section.kind && other.id === section.id) continue
    const { kind, value } = other
    if (kind === 'route_rule' || kind === 'dns_rule') {
      const match = ruleTree(value).find(rule => section.kind === 'endpoint' &&
        (refers(rule.inbound, section) || (kind === 'route_rule' && refers(rule.preferred_by, section))))
      if (match || (kind === 'route_rule' && refers(value.outbound, section)))
        blockers.push(kind === 'route_rule' ? '路由规则：' + routeMatches.matchSummary(value, true) : 'DNS 规则：inbound')
    }
    if (kind === 'dns_server' && value.type === 'tailscale' && section.kind === 'endpoint' && value.endpoint === label(section))
      blockers.push('Tailscale DNS 服务器：' + label(other))
    if (kind === 'route' && refers(value.final, section)) blockers.push('路由：默认出站')
    if (kind === 'clash_api' && refers(value.external_ui_download_detour, section)) blockers.push('Clash API：经由它下载面板')
    if (names[kind] && [value, value.derp_dialer, value.wireguard_dialer].some(dial => isObject(dial) && refers(dial.detour, section))) {
      const owner = kind === 'ntp' ? 'NTP' : names[kind] + ' ' + label(other)
      blockers.push(owner + ' 的拨号字段引用了这个出站')
    }
  }
  return { groups, blockers }
}

// Subscriptions own final tags even for nodes excluded by their filter.
export function subscriptionTags(state?: GroupState, except?: string) {
  const tags = new Set<string>()
  for (const [id, nodes] of Object.entries(state?.nodes ?? {}))
    if (id !== except) for (const node of nodes) tags.add(node.tag)
  return tags
}

export function tagError(tag: string, taken: string[], subscribed?: ReadonlySet<string>) {
  if (tag === 'GLOBAL') return 'GLOBAL 是保留标签'
  if (taken.includes(tag)) return '该标签已被节点、策略组或端点使用'
  if (subscribed?.has(tag)) return '该标签已被订阅节点使用，请更换标签'
}

// a name not taken by any outbound, for a copy
export function copyName(profile: Profile, name: string, subscribed: ReadonlySet<string> = new Set()) {
  const taken = new Set(profile.destinations.map(label))
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? `${name} 副本` : `${name} 副本 ${i}`
    if (!taken.has(candidate) && !subscribed.has(candidate)) return candidate
  }
}
