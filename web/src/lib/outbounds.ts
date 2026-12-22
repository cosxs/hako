import { list } from '@/lib/config'
import { isGroup, label, type OutboundItem, type Profile } from '@/lib/policy'
import { ACTION_FIELDS } from '@/lib/route-actions'

// Native references always name tags. Only edits and subscription caches use IDs.
export function findOutbound(profile: Profile, ref: string) {
  return profile.outbounds.find(item => label(item) === ref)
}

function refers(value: unknown, section: OutboundItem) {
  return list(value).includes(label(section))
}

// the groups that contain a group, directly or through others, as the
// generator finds them: a group contains those it lists, and Global takes
// every group not hidden. One of them listed by the group makes a loop
export function groupContainers(profile: Profile, name: string | null) {
  const groups = profile.outbounds.filter(isGroup)
  const contains = (group: OutboundItem, member: OutboundItem) =>
    group !== member && (refers(group.value.outbounds, member) || refers(group.extra.include_other_group, member) || (group.id === 'global' && !member.extra.hidden))
  const containers = new Set<OutboundItem>()
  const self = groups.find((group) => group.id === name)
  if (!self) return containers

  for (let grown = true; grown;) {
    grown = false
    for (const group of groups)
      if (group !== self && !containers.has(group) && [self, ...containers].some((member) => contains(group, member))) {
        containers.add(group)
        grown = true
      }
  }
  return containers
}

// what uses an outbound: the groups that list it or default to it, which
// deleting it leaves without it, and the rest by where it is, which keep it
// from being deleted: a rule or anything connecting through it would go
// elsewhere unnoticed
export function outboundUsers(profile: Profile, section: OutboundItem) {
  const groups = profile.outbounds.filter(
    (group) => isGroup(group) && group !== section && (refers(group.value.outbounds, section) || refers(group.extra.include_other_group, section) || refers(group.value.default, section)),
  )
  const blockers: string[] = []

  const names: Record<string, string> = { dns_server: 'DNS 服务器', ntp: 'NTP', http_client: 'HTTP 客户端', outbound: '节点' }
  for (const other of profile.items) {
    if (other === section) continue
    const { kind, value, extra } = other
    if (kind === 'route_rule' && refers(value.outbound, section)) {
      const key = Object.keys(value).find(k => !ACTION_FIELDS.has(k) && !['action', 'type', 'mode', 'invert'].includes(k))
      const summary = key ? key + ' ' + list(value[key]).slice(0, 3).join('、') : '没有条件的规则'
      blockers.push('规则：' + (extra.comment || summary))
    }
    if (kind === 'route' && refers(value.final, section)) blockers.push('路由：默认出站')
    if (kind === 'clash_api' && refers(value.external_ui_download_detour, section)) blockers.push('Clash API：经由它下载面板')
    if (names[kind] && refers(value.detour, section)) {
      const owner = kind === 'ntp' ? 'NTP' : names[kind] + ' ' + label(other)
      blockers.push(owner + ' 的拨号字段引用了这个出站')
    }
  }
  return { groups, blockers }
}

// a name not taken by any outbound, for a copy
export function copyName(profile: Profile, name: string, subscribed: ReadonlySet<string> = new Set()) {
  const taken = new Set(profile.outbounds.map(label))
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? `${name} 副本` : `${name} 副本 ${i}`
    if (!taken.has(candidate) && !subscribed.has(candidate)) return candidate
  }
}
