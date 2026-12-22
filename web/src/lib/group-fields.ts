import { addItem, applyEdits, editItem, list, mergeDraft, sameValue, text } from '@/lib/config'
import { durationField } from '@/lib/duration'
import type { GroupState } from '@/lib/groups'
import { findOutbound } from '@/lib/outbounds'
import { isGroup, label, type OutboundItem, type Profile } from '@/lib/policy'
import { outboundText } from '@/lib/rules'
import { DEFAULT_TEST_URL } from '@/lib/settings'

const testDefaults = { interval: '3', tolerance: '50', idle_timeout: '30' }
export const groupTypes = { selector: 'selector', urltest: 'urltest' }

function tolerance(input: string) {
  return Number(input) === 0 ? testDefaults.tolerance : input.trim()
}

export function groupFields(section: OutboundItem | null, tag: string) {
  const v = section?.value
  const extra = section?.extra
  return {
    tag,
    type: v?.type || 'selector',
    default: v?.default || '',
    url: text(v?.url) || DEFAULT_TEST_URL,
    interval: durationField(v?.interval, 'm') || testDefaults.interval,
    tolerance: tolerance(text(v?.tolerance)),
    idle_timeout: durationField(v?.idle_timeout, 'm') || testDefaults.idle_timeout,
    interrupt_exist_connections: !!v?.interrupt_exist_connections,
    hidden: !!extra?.hidden,
    outbounds: list(v?.outbounds),
    include_other_group: list(extra?.include_other_group),
    include_all_proxies: !!extra?.include_all_proxies,
    policy_regex_filter: extra?.policy_regex_filter ?? '',
    policy_path: extra?.policy_path ?? '',
    update_interval: extra?.update_interval === '0' ? '0' : durationField(extra?.update_interval, 'h') || '24',
    external_policy_name_prefix: extra?.external_policy_name_prefix ?? '',
    user_agent: extra?.user_agent ?? '',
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
function duration(input: string, unit: 'h' | 'm', previous?: string) {
  const value = input.trim()
  if (typeof previous === 'string' && value && value === durationField(previous, unit)) return previous
  if (unit === 'h') {
    const hours = Number(value || '24')
    if (!hours) return '0'
    return Number.isInteger(hours) ? `${hours}h` : `${Math.round(hours * 3600)}s`
  }
  return value ? `${value}m` : ''
}

function groupOptions(v: GroupFields, item: OutboundItem | null) {
  const source = v.policy_path.trim()
  const test = v.type === 'urltest'
  return {
    value: {
      tag: v.tag.trim(),
      type: v.type,
      outbounds: v.outbounds,
      default: test ? undefined : v.default || undefined,
      url: test ? v.url.trim() || undefined : undefined,
      interval: test ? duration(v.interval, 'm', item?.value.interval) || undefined : undefined,
      idle_timeout: test ? duration(v.idle_timeout, 'm', item?.value.idle_timeout) || undefined : undefined,
      tolerance: test ? Number(tolerance(v.tolerance)) : undefined,
      interrupt_exist_connections: v.interrupt_exist_connections || undefined,
    },
    extra: {
      hidden: v.hidden,
      include_other_group: v.include_other_group,
      include_all_proxies: v.include_all_proxies,
      policy_regex_filter: v.policy_regex_filter.trim(),
      policy_path: source,
      update_interval: source ? duration(v.update_interval, 'h', item?.extra.update_interval) : '',
      external_policy_name_prefix: source ? v.external_policy_name_prefix.trim() : '',
      user_agent: source ? v.user_agent.trim() : '',
    },
  }
}

export function saveGroup(profile: Profile, item: OutboundItem | null, copy: boolean, draft: GroupFields) {
  const next = groupOptions(draft, item)
  if (!item) return applyEdits(profile, addItem('outbound', next.value, next.extra))
  const old = groupOptions(groupFields(item, label(item)), item)
  if (copy) {
    const value = mergeDraft(item.value, old.value, next.value)
    return applyEdits(profile, addItem('outbound', value, next.extra))
  }
  const extra = Object.fromEntries(Object.entries(next.extra)
    .filter(([key, v]) => !sameValue(old.extra[key as keyof typeof old.extra], v)))
  return applyEdits(profile, editItem(item, old.value, next.value, extra))
}

// Use the saved subscription when suggesting selector defaults.
export function defaultChoices(profile: Profile, state: GroupState | undefined, section: OutboundItem | null,
  value: GroupFields) {
  const result: Record<string, string> = { '': '第一个成员' }
  const filter = pattern(value.policy_regex_filter)
  const sources = new Map(Object.values(state?.nodes ?? {}).flat().map((node) => [node.tag, node.name]))
  const add = (ref: string, dynamic = true, original?: string) => {
    const item = findOutbound(profile, ref)
    const name = item ? label(item) : ref
    if (dynamic && !filter?.test(original ?? sources.get(name) ?? name)) return
    result[name] = outboundText(profile, ref)
  }
  for (const ref of value.outbounds) add(ref, false)
  for (const ref of value.include_other_group) {
    const other = findOutbound(profile, ref)
    if (other) for (const name of state?.members[other.id] ?? []) add(name)
  }
  if (value.include_all_proxies)
    for (const item of profile.outbounds)
      if (!isGroup(item) && item.value.type !== 'direct' && item.value.type !== 'shadowtls' && item.extra.enabled) add(label(item))
  const nodes = section && value.policy_path && value.policy_path === section.extra.policy_path ? state?.nodes[section.id] : undefined
  if (nodes) {
    const prefix = value.external_policy_name_prefix.trim()
    for (const node of nodes) add(prefix ? `${prefix} · ${node.name}` : node.name, true, node.name)
  }
  return result
}
