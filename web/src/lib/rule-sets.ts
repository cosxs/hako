import { ruleSets } from '@/lib/conditions'
import { addItem, applyEdits, deleteItem, editItem, itemsOf, list, type Item } from '@/lib/config'
import { durationField } from '@/lib/duration'
import { headlessRulesError, headlessSummary, readHeadlessRules } from '@/lib/headless-rules'
import { label, type Profile } from '@/lib/policy'
import type { MatchRule } from '@/lib/rule-matches'
import { nativeRuleUsers, ruleTree } from '@/lib/rule-references'
import { ruleText } from '@/lib/rules'
import { inboundLabel, readInbounds, type Inbound } from '@/lib/takeover'
import type { RuleSet } from '@/sing-box/config'

export { ruleSets }
export type SetItem = Item<'rule_set'>

export const RULE_SET_TYPES = { remote: '远程', local: '本地', inline: '内联' }
type RuleSetType = keyof typeof RULE_SET_TYPES
export const RULE_SET_FORMATS = { '': '自动识别', binary: 'binary', source: 'source' }
const DEFAULT_RULE_SET_HOURS = '24'

export function validRuleSetHours(input: string) {
  const hours = input.trim()
  return !hours || (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(hours) && Number.isFinite(Number(hours)) && Number(hours) > 0)
}

function ruleSetInterval(input: string, previous?: string) {
  const hours = input.trim() || DEFAULT_RULE_SET_HOURS
  // Preserve the exact duration when an existing interval is a repeating fraction of an hour.
  if (typeof previous === 'string' && hours === durationField(previous, 'h')) return previous
  if (!validRuleSetHours(hours)) throw new Error('请填写大于 0 的小时数')
  return `${hours}h`
}

export function ruleSetType(set: SetItem): RuleSetType {
  return set.value.type ?? 'inline'
}

// Match sing-box's case-sensitive extension check on the URL path.
// Never infer the format from a query parameter or a fallback file.
export function inferRuleSetFormat(source: string) {
  let path: string
  try {
    path = decodeURIComponent(new URL(source.trim(), 'file:///').pathname)
  } catch {
    return ''
  }
  if (path.endsWith('.json')) return 'source'
  if (path.endsWith('.srs')) return 'binary'
  return ''
}

// The list shows the effective format. The editor preserves an omitted format.
export function ruleSetFormat(set: SetItem) {
  if (ruleSetType(set) === 'inline') return ''
  return String(set.value.format || inferRuleSetFormat(ruleSetSource(set)) || '—')
}

// where a rule set is: its address, its path, or its rules
export function ruleSetSource(set: SetItem) {
  const type = ruleSetType(set)
  if (type === 'inline') return headlessSummary(set.value.rules)
  const value = type === 'remote' ? set.value.url : set.value.path
  return typeof value === 'string' ? value.replace(/\s+/g, ' ') : ''
}

export function ruleSetUsers(profile: Profile, inbounds: Inbound[], set: SetItem) {
  const tag = label(set)
  const users: string[] = []
  for (const item of itemsOf(profile, 'route_rule')) {
    if (!ruleTree(item.value).some(rule => list(rule.rule_set).includes(tag))) continue
    const text = ruleText(item)
    users.push('规则：' + (item.extra.comment || text.type + ' ' + text.value))
  }
  const dns = nativeRuleUsers(profile, set)
  if (dns) users.push('DNS 规则 ' + dns + ' 条')
  for (const inbound of inbounds) {
    const name = inbound.value.type === 'tun' ? 'TUN' : inboundLabel(inbound)
    if (list(inbound.value.route_address_set).includes(tag)) users.push('接管：' + name + ' 接管的规则集')
    if (list(inbound.value.route_exclude_address_set).includes(tag)) users.push('接管：' + name + ' 绕过的规则集')
  }
  return users
}

export type RuleSetValues = {
  tag: string
  type: RuleSetType
  format: string
  url: string
  path: string
  rules: MatchRule[] | null
  initial_path: string
  update_interval: string
  http_client: string
}

export function ruleSetValues(section: SetItem | null): RuleSetValues {
  const v = section?.value
  return {
    type: section ? ruleSetType(section) : 'remote',
    tag: v?.tag ?? '',
    format: v?.format ?? '',
    url: v?.url ?? '',
    initial_path: v?.initial_path ?? '',
    http_client: v?.http_client ?? '',
    update_interval: durationField(v?.update_interval, 'h') || DEFAULT_RULE_SET_HOURS,
    path: v?.path ?? '',
    rules: readHeadlessRules(v?.rules),
  }
}

function ruleSetOptions(v: RuleSetValues, original?: RuleSet): RuleSet {
  const base = { type: v.type, tag: v.tag.trim() }
  if (v.type === 'inline') return { ...base, rules: v.rules ?? [] }
  const format = v.format || undefined
  if (v.type === 'local') return { ...base, format, path: v.path.trim() }
  return {
    ...base, format, url: v.url.trim(), initial_path: v.initial_path.trim() || undefined,
    http_client: v.http_client || undefined, update_interval: ruleSetInterval(v.update_interval, original?.update_interval),
  }
}

export function saveRuleSet(profile: Profile, section: SetItem | null, values: RuleSetValues) {
  if (values.type === 'inline') {
    const error = headlessRulesError(values.rules)
    if (error) throw new Error(error)
  }
  const next = ruleSetOptions(values, section?.value)
  return applyEdits(profile, section
    ? editItem(section, ruleSetOptions(ruleSetValues(section), section.value), next)
    : addItem('rule_set', next))
}

export async function deleteRuleSet(profile: Profile, section: SetItem) {
  const { items: inbounds } = await readInbounds()
  if (ruleSetUsers(profile, inbounds, section).length) throw new Error('规则集仍在使用')
  await applyEdits(profile, deleteItem(section))
}
