import { referenceKey, referenceLabel, referenceTag } from '@/lib/outbound-reference'
import type { OutboundReference } from '@/sing-box/shared/dial'
import { addItem, editItem, list, mergeDraft, sameValue, text } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { durationField, validHours, validMinutes } from '@/lib/duration'
import type { GroupState } from '@/lib/groups'
import { tagError } from '@/lib/outbounds'
import { label, type OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { DEFAULT_TEST_URL } from '@/api/settings'

const testDefaults = { interval: '3', tolerance: '50', idle_timeout: '30' }
export const groupTypes = { selector: 'selector', urltest: 'urltest' }

function tolerance(input: string) {
  return Number(input) === 0 ? testDefaults.tolerance : input.trim()
}

export function groupFields(section: OutboundItem | null, tag: string) {
  const v = section?.value
  const extra = section?.extra
  const sub = extra?.subscription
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
    outbounds: v?.outbounds ?? [],
    members: {
      include_other_group: list(extra?.members?.include_other_group),
      include_all_proxies: !!extra?.members?.include_all_proxies,
      policy_regex_filter: extra?.members?.policy_regex_filter ?? '',
    },
    subscription: {
      enabled: sub?.enabled ?? false,
      policy_path: sub?.policy_path ?? '',
      update_interval: sub?.update_interval === '0' ? '0' : durationField(sub?.update_interval, 'h') || '24',
      external_policy_name_prefix: sub?.external_policy_name_prefix ?? '',
      user_agent: sub?.user_agent ?? '',
    },
  }
}

export type GroupFields = ReturnType<typeof groupFields>
export type GroupFieldKey = Exclude<keyof GroupFields, 'members' | 'subscription'>
  | keyof GroupFields['members'] | keyof GroupFields['subscription']
type GroupErrors = Partial<Record<GroupFieldKey, string>>

function validUrl(value: string) {
  return /^https?:\/\/[^/\s?#]+\S*$/i.test(value) && URL.canParse(value)
}

export function groupErrors(value: GroupFields, taken: string[], subscribed?: ReadonlySet<string>): GroupErrors {
  const errors: GroupErrors = {}
  const tag = value.tag.trim()
  const conflict = tag ? tagError(tag, taken, subscribed) : '请填写策略组标签'
  if (conflict) errors.tag = conflict
  const keys = value.outbounds.map(referenceKey)
  if (new Set(keys).size !== keys.length) errors.outbounds = '请为重复的端点选择不同的对等方或出口节点'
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
  const sub = value.subscription
  if (sub.enabled) {
    if (!validUrl(sub.policy_path.trim())) errors.policy_path = '请填写有效的 HTTP 或 HTTPS 订阅地址'
    const hours = sub.update_interval.trim()
    const seconds = Math.round(Number(hours) * 3600)
    if (hours && hours !== '0' && (!validHours(hours) || !Number.isSafeInteger(seconds) || seconds < 60))
      errors.update_interval = '更新间隔至少为 1 分钟，0 表示仅手动更新'
    if (/[\r\n]/.test(sub.user_agent)) errors.user_agent = 'User-Agent 不能换行'
    if (/[=\r\n]/.test(sub.external_policy_name_prefix)) errors.external_policy_name_prefix = '节点前缀不能包含等号或换行'
  } else if (!sub.policy_path.trim() && !value.outbounds.length && !value.members.include_other_group.length && !value.members.include_all_proxies) {
    errors.outbounds = '请添加成员、引入其他策略组、本地节点或配置订阅'
  }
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
  const sub = v.subscription
  const source = sub.policy_path.trim()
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
      members: { ...v.members, policy_regex_filter: v.members.policy_regex_filter.trim() },
      subscription: {
        enabled: sub.enabled,
        policy_path: source,
        update_interval: duration(sub.update_interval, 'h', item?.extra.subscription?.update_interval),
        external_policy_name_prefix: sub.external_policy_name_prefix.trim(),
        user_agent: sub.user_agent.trim(),
      },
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

// Send only membership inputs. Neither credentials nor subscription URLs
// belong in a query key, and a new source has no local cache to inspect.
export function memberDraft(value: GroupFields, section: OutboundItem | null) {
  const sub = value.subscription
  const saved = section?.extra.subscription
  const source = sub.enabled && section && section.extra.last_update !== '0' && sub.policy_path.trim()
    && sub.policy_path.trim() === saved?.policy_path && sub.user_agent.trim() === (saved.user_agent ?? '') ? section.id : ''
  return {
    source,
    external_policy_name_prefix: source ? sub.external_policy_name_prefix.trim() : '',
    outbounds: value.outbounds,
    members: { ...value.members, policy_regex_filter: value.members.policy_regex_filter.trim() },
  }
}

export function defaultChoices(members: OutboundReference[]) {
  return { '': '第一个成员', ...Object.fromEntries(members.map(ref => [referenceKey(ref), referenceLabel(ref)])) }
}

function withPrefix(prefix: string, name: string) {
  return prefix.trim() ? prefix.trim() + ' · ' + name : name
}

// A copy owns a separate cache and needs distinct final labels. Keep its
// selected default attached to the same source node as the prefix changes.
export function prefixChange(value: GroupFields, prefix: string, nodes: GroupState['nodes'][string] = []) {
  const was = value.default
  const selected = nodes.find(node => withPrefix(value.subscription.external_policy_name_prefix, node.name) === referenceTag(was))
  const tag = selected && withPrefix(prefix, selected.name)
  return {
    ...value, subscription: { ...value.subscription, external_policy_name_prefix: prefix },
    default: tag ? typeof was === 'string' ? tag : { ...was, tag } : was,
  }
}

export function prefixError(value: GroupFields, nodes: GroupState['nodes'][string], taken: string[], subscribed: ReadonlySet<string>) {
  if (!value.subscription.enabled) return
  const local = new Set([...taken, value.tag.trim()])
  for (const node of nodes) {
    const tag = withPrefix(value.subscription.external_policy_name_prefix, node.name)
    if (local.has(tag) || subscribed.has(tag)) return '订阅节点「' + tag + '」重名，请调整节点前缀'
  }
}
