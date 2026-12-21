import { duration } from '@/lib/client-fields'
import { isGroup, label, type Profile } from '@/lib/policy'
import { ACTION_FIELDS } from '@/lib/route-actions'
import { call } from '@/lib/ubus'
import { deleteSection, type ConfigSection } from '@/lib/config'

// editing the outbounds of a profile, groups and nodes alike. A reference to
// an outbound is its section name or its tag, as the generator looks one up

export function list(value: string | string[] | undefined) {
  if (value == null || value === '') return []
  return Array.isArray(value) ? value : [value]
}

// the outbound a reference names: a group or node of the profile
export function findOutbound(profile: Profile, ref: string) {
  return profile.outbounds.find((section) => section['.name'] === ref) ?? profile.outbounds.find((section) => section.tag === ref)
}

function refers(value: string | string[] | undefined, section: ConfigSection) {
  return list(value).some((ref) => ref === section['.name'] || ref === label(section))
}

// the groups that contain a group, directly or through others, as the
// generator finds them: a group contains those it lists, and Global takes
// every group not hidden. One of them listed by the group makes a loop
export function groupContainers(profile: Profile, name: string | null) {
  const groups = profile.outbounds.filter(isGroup)
  const contains = (group: ConfigSection, member: ConfigSection) =>
    group !== member && (refers(group.outbounds, member) || refers(group.include_other_group, member) || (group['.name'] === 'global' && member.hidden !== '1'))
  const containers = new Set<ConfigSection>()
  const self = groups.find((group) => group['.name'] === name)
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
export function outboundUsers(profile: Profile, section: ConfigSection) {
  const groups = profile.outbounds.filter(
    (group) => isGroup(group) && group !== section && (refers(group.outbounds, section) || refers(group.include_other_group, section) || refers(group.default, section)),
  )
  const blockers: string[] = []

  for (const other of profile.sections) {
    if (other === section) continue
    const type = other['.type']
    if (type === 'route_rule' && other.outbound != null && refers(other.outbound, section)) blockers.push(`规则：${describeRule(other)}`)
    if (type === 'route' && refers(other.final, section)) blockers.push('路由：默认出站')
    if (other.detour != null && refers(other.detour, section)) blockers.push(`${SECTION_NAMES[type] ?? type} ${label(other)}：经由它连接`)
    if ((type === 'outbound' || type === 'http_client' || type === 'ntp' || type === 'dns_server') && typeof other.dial_fields === 'string') {
      const detour = dialDetour(other.dial_fields)
      if (detour && refers(detour, section)) {
        const owner = type === 'ntp' ? 'NTP' : `${SECTION_NAMES[type]} ${label(other)}`
        blockers.push(`${owner} 的拨号字段引用了这个出站`)
      }
    }
  }
  if (profile.clashDetour && refers(profile.clashDetour, section)) blockers.push('Clash API：经由它下载面板')

  return { groups, blockers }
}

const SECTION_NAMES: Record<string, string> = { dns_server: 'DNS 服务器', ntp: 'NTP', http_client: 'HTTP 客户端', outbound: '节点' }

// the options of a rule that are no condition
const RULE_OPTIONS = new Set(['action', ...ACTION_FIELDS, 'builtin', 'hidden', 'enabled', 'comment', 'type', 'mode', 'id', 'invert'])

// a rule as its comment, or else its first condition
export function describeRule(rule: ConfigSection) {
  if (rule.comment) return String(rule.comment)
  const key = Object.keys(rule).find((key) => !key.startsWith('.') && !RULE_OPTIONS.has(key))
  if (!key) return '没有条件的规则'
  const values = list(rule[key])
  return `${key} ${values.slice(0, 3).join('、')}${values.length > 3 ? ' 等' : ''}`
}

function dialDetour(json: string) {
  try {
    const fields = JSON.parse(json)
    return typeof fields?.detour === 'string' ? (fields.detour as string) : undefined
  } catch {
    return undefined
  }
}

// The router checks the proposed tag against the latest subscription cache
// before committing the node, even if a download finished during editing.
export async function saveNode(profile: string, section: ConfigSection | null, values: Record<string, string | string[]>) {
  const name = section?.['.name'] ?? `node_${Date.now()}`
  const response = await call<{ result: boolean; error?: string }>('luci.hako', 'node_save', { profile, name, values: JSON.stringify(values) })
  if (!response.result) throw new Error(response.error || '节点保存失败')
}

// Native section identities are independent of a row's position.
export async function deleteSections(profile: Profile, deleted: ConfigSection[]) {
  for (const section of deleted) await deleteSection(profile.config, section['.name'])
}

// a name not taken by any outbound, for a copy
export function copyName(profile: Profile, name: string, subscribed: ReadonlySet<string> = new Set()) {
  const taken = new Set(profile.outbounds.map(label))
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? `${name} 副本` : `${name} 副本 ${i}`
    if (!taken.has(candidate) && !subscribed.has(candidate)) return candidate
  }
}

// Display durations in the fixed unit chosen by each form.
const UNITS: Record<string, number> = {
  ns: 1e-6, us: 1e-3, µs: 1e-3, μs: 1e-3, ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000,
}

function durationMs(value: string) {
  if (!duration.test(value) || value.startsWith('-')) return null
  let ms = 0
  for (const [, n, unit] of value.matchAll(/([\d.]+)(ns|us|µs|μs|ms|s|m|h|d)/g)) ms += Number(n) * UNITS[unit]
  return ms
}

export function durationField(value: string | string[] | undefined, unit: 's' | 'm' | 'h') {
  const ms = durationMs(typeof value === 'string' ? value : '')
  return ms && Number.isFinite(ms)
    ? (ms / UNITS[unit]).toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 }) : ''
}
