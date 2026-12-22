import { flag, list, type ConfigSection } from '@/lib/config'
import { durationField } from '@/lib/duration'
import type { GroupOptions, GroupState } from '@/lib/groups'
import { findOutbound } from '@/lib/outbounds'
import { isGroup, label, type Profile } from '@/lib/policy'
import { outboundText } from '@/lib/rules'
import { DEFAULT_TEST_URL } from '@/lib/settings'

const testDefaults = { interval: '3', tolerance: '50', idle_timeout: '30' }
export const groupTypes = { selector: 'selector', urltest: 'urltest' }

function tolerance(input: string) {
  return Number(input) === 0 ? testDefaults.tolerance : input.trim()
}

export function groupFields(section: ConfigSection | null, tag: string) {
  const text = (key: string) => typeof section?.[key] === 'string' ? section[key] as string : ''
  return {
    tag,
    type: text('type') || 'selector',
    default: text('default'),
    url: text('url') || DEFAULT_TEST_URL,
    interval: durationField(section?.interval, 'm') || testDefaults.interval,
    tolerance: tolerance(text('tolerance')),
    idle_timeout: durationField(section?.idle_timeout, 'm') || testDefaults.idle_timeout,
    interrupt_exist_connections: flag(section?.interrupt_exist_connections),
    hidden: flag(section?.hidden),
    outbounds: list(section?.outbounds),
    include_other_group: list(section?.include_other_group),
    include_all_proxies: flag(section?.include_all_proxies),
    policy_regex_filter: text('policy_regex_filter'),
    policy_path: text('policy_path'),
    update_interval: text('update_interval') === '0' ? '0' : durationField(section?.update_interval, 'h') || '24',
    external_policy_name_prefix: text('external_policy_name_prefix'),
    user_agent: text('user_agent'),
  }
}

export type GroupFields = ReturnType<typeof groupFields>
type GroupErrors = Partial<Record<keyof GroupFields, string>>

function validMinutes(value: string) {
  const ns = Number(value) * 60e9
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && ns >= 1 && ns < 2 ** 63
}

function validUrl(value: string) {
  return /^https?:\/\/[^/\s?#]+\S*$/i.test(value) && URL.canParse(value)
}

function pattern(value: string) {
  try {
    return new RegExp(value.trim(), 'i')
  } catch {
    return null
  }
}

export function groupErrors(value: GroupFields, taken: string[]): GroupErrors {
  const errors: GroupErrors = {}
  const tag = value.tag.trim()
  if (!tag) errors.tag = '请填写策略组标签'
  else if (tag === 'GLOBAL') errors.tag = 'GLOBAL 是保留标签'
  else if (taken.includes(tag)) errors.tag = '该标签已被使用'
  if (!Object.hasOwn(groupTypes, value.type)) errors.type = '请选择策略组类型'
  if (value.type === 'urltest') {
    if (value.url.trim() && !validUrl(value.url.trim())) errors.url = '请填写有效的 HTTP 或 HTTPS 地址'
    const interval = value.interval.trim() || testDefaults.interval
    const idle = value.idle_timeout.trim() || testDefaults.idle_timeout
    if (!validMinutes(interval)) errors.interval = '请填写大于 0 的分钟数'
    if (!validMinutes(idle)) errors.idle_timeout = '请填写大于 0 的分钟数'
    if (!errors.interval && !errors.idle_timeout && Number(interval) > Number(idle)) errors.interval = 'interval 不能大于 idle_timeout'
    if (!/^\d*$/.test(value.tolerance) || Number(value.tolerance) > 65535) errors.tolerance = '请填写 0 到 65535 之间的整数'
  }
  if (value.policy_path.trim()) {
    if (!validUrl(value.policy_path.trim())) errors.policy_path = '请填写有效的 HTTP 或 HTTPS 订阅地址'
    const hours = value.update_interval.trim()
    if (hours && (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(hours) || !Number.isSafeInteger(Math.round(Number(hours) * 3600)) || (Number(hours) > 0 && Number(hours) * 3600 < 1)))
      errors.update_interval = '请填写非负小时数，0 表示仅手动更新，最小精度为秒'
    if (/[\r\n]/.test(value.user_agent)) errors.user_agent = 'User-Agent 不能换行'
    if (/[=\r\n]/.test(value.external_policy_name_prefix)) errors.external_policy_name_prefix = '节点前缀不能包含等号或换行'
  } else if (!value.outbounds.length && !value.include_other_group.length && !value.include_all_proxies) {
    errors.outbounds = '请添加成员、引入其他策略组、本地节点或配置订阅'
  }
  if (!pattern(value.policy_regex_filter)) errors.policy_regex_filter = '正则表达式无效'
  return errors
}

// Use the original duration when its value is a repeating fraction of the display unit.
function duration(input: string, unit: 'h' | 'm', previous?: string | string[]) {
  const value = input.trim()
  if (typeof previous === 'string' && value && value === durationField(previous, unit)) return previous
  if (unit === 'h') {
    const hours = Number(value || '24')
    if (!hours) return '0'
    return Number.isInteger(hours) ? `${hours}h` : `${Math.round(hours * 3600)}s`
  }
  return value ? `${value}m` : ''
}

export function groupOptions(value: GroupFields, section: ConfigSection | null): GroupOptions {
  const auto = value.type === 'urltest'
  const source = value.policy_path.trim()
  return {
    tag: value.tag.trim(), type: value.type, hidden: value.hidden ? '1' : '',
    outbounds: value.outbounds, include_other_group: value.include_other_group,
    include_all_proxies: value.include_all_proxies ? '1' : '',
    policy_regex_filter: value.policy_regex_filter.trim(),
    default: auto ? '' : value.default,
    url: auto ? value.url.trim() : '',
    interval: auto ? duration(value.interval, 'm', section?.interval) : '',
    idle_timeout: auto ? duration(value.idle_timeout, 'm', section?.idle_timeout) : '',
    tolerance: auto ? tolerance(value.tolerance) : '',
    interrupt_exist_connections: value.interrupt_exist_connections ? '1' : '',
    policy_path: source,
    update_interval: source ? duration(value.update_interval, 'h', section?.update_interval) : '',
    external_policy_name_prefix: source ? value.external_policy_name_prefix.trim() : '',
    user_agent: source ? value.user_agent.trim() : '',
  }
}

// Use the saved subscription when suggesting selector defaults.
export function defaultChoices(profile: Profile, state: GroupState | undefined, section: ConfigSection | null,
  value: GroupFields) {
  const result: Record<string, string> = { '': '第一个成员' }
  const filter = pattern(value.policy_regex_filter)
  const sources = new Map(Object.values(state?.nodes ?? {}).flat().map((node) => [node.tag, node.name]))
  const selected = findOutbound(profile, value.default)
  const add = (ref: string, dynamic = true, original?: string) => {
    const item = findOutbound(profile, ref)
    const name = item ? label(item) : ref
    if (dynamic && !filter?.test(original ?? sources.get(name) ?? name)) return
    result[item && item === selected ? value.default : item?.['.name'] ?? ref] = outboundText(profile, ref)
  }
  for (const ref of value.outbounds) add(ref, false)
  for (const ref of value.include_other_group) {
    const other = findOutbound(profile, ref)
    if (other) for (const name of state?.members[other['.name']] ?? []) add(name)
  }
  if (value.include_all_proxies)
    for (const item of profile.outbounds)
      if (!isGroup(item) && item.type !== 'direct' && item.type !== 'shadowtls' && item.enabled !== '0') add(item['.name'])
  const nodes = section && value.policy_path && value.policy_path === section.policy_path ? state?.nodes[section['.name']] : undefined
  if (nodes) {
    const prefix = value.external_policy_name_prefix.trim()
    for (const node of nodes) add(prefix ? `${prefix} · ${node.name}` : node.name, true, node.name)
  }
  return result
}
