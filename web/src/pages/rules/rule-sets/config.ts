import { z } from 'zod'

import { ruleSets } from '@/lib/conditions'
import { addItem, deleteItem, editItem, itemsOf, list, type Item } from '@/lib/config'
import { applyEdits, readInbounds } from '@/api/config'
import { durationField, hoursOption, validHours } from '@/lib/duration'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { type MatchRule, ruleText } from '@/lib/rule-matches'
import { nativeRuleUsers, ruleTree } from '@/lib/rule-references'
import { inboundLabel, type Inbound } from '@/lib/inbounds/device'
import { headlessMatches, headlessRulesError, readHeadlessRules } from '@/pages/rules/rule-sets/headless'
import type { RuleSet } from '@/sing-box/config'

export { ruleSets }
export type SetItem = Item<'rule_set'>

export const RULE_SET_TYPES = { remote: '远程', local: '本地', inline: '内联' }
type RuleSetType = keyof typeof RULE_SET_TYPES
export const RULE_SET_FORMATS = { '': '自动识别', binary: 'binary', source: 'source' }
const DEFAULT_RULE_SET_HOURS = '24'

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

// Count top-level rules, just as the inline editor does.
export function ruleSetSource(set: SetItem) {
  const type = ruleSetType(set)
  if (type === 'inline') return `${set.value.rules?.length ?? 0} 条规则`
  const value = type === 'remote' ? set.value.url : set.value.path
  return typeof value === 'string' ? value.replace(/\s+/g, ' ') : ''
}

// Search inline conditions without putting their contents in cells or tooltips.
export function ruleSetMatches(set: SetItem, query: string) {
  if (!query || label(set).toLowerCase().includes(query) || ruleSetSource(set).toLowerCase().includes(query)) return true
  return ruleSetType(set) === 'inline' && !!readHeadlessRules(set.value.rules)?.some(
    rule => headlessMatches.matchSummary(rule).toLowerCase().includes(query),
  )
}

export function ruleSetUsers(profile: Profile, inbounds: Inbound[], set: SetItem) {
  const tag = label(set)
  const users: string[] = []
  for (const item of itemsOf(profile, 'route_rule')) {
    if (!ruleTree(item.value).some(rule => list(rule.rule_set).includes(tag))) continue
    const text = ruleText(item)
    users.push('规则：' + text.type + ' ' + text.value)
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

const absolutePath = (value: string) => value.startsWith('/') && value.length > 1 && !/[\r\n]/.test(value)

export function ruleSetSchema(profile: Profile, section: SetItem | null) {
  const others = ruleSets(profile).filter(set => set.id !== section?.id).map(label)
  return z
    .object({
      tag: z.string(),
      type: z.enum(['remote', 'local', 'inline']),
      format: z.string(),
      url: z.string(),
      path: z.string(),
      rules: z.custom<RuleSetValues['rules']>(),
      initial_path: z.string(),
      update_interval: z.string(),
      http_client: z.string(),
    })
    .superRefine((value, context) => {
      const fail = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
      const tag = value.tag.trim()
      if (!tag) fail('tag', '请填写规则集标签')
      else if (others.includes(tag)) fail('tag', '该标签已被使用')
      if (value.type === 'inline') {
        const error = headlessRulesError(value.rules)
        if (error) fail('rules', error)
        return
      }
      const remote = value.type === 'remote'
      const source = (remote ? value.url : value.path).trim()
      if (remote) {
        if (!/^https?:\/\/\S+$/i.test(source) || !URL.canParse(source)) fail('url', '请填写有效的 HTTP 或 HTTPS 地址')
        const initial = value.initial_path.trim()
        if (initial && !absolutePath(initial)) fail('initial_path', '请填写初始规则集文件的绝对路径')
        if (!validHours(value.update_interval)) fail('update_interval', '请填写大于 0 的小时数')
      } else if (!absolutePath(source)) {
        fail('path', '请填写本地规则集文件的绝对路径')
      }
      if (!Object.hasOwn(RULE_SET_FORMATS, value.format)) fail('format', '请选择规则集格式')
      else if (!value.format && source && !inferRuleSetFormat(source)) {
        fail('format', '无法从文件扩展名识别格式，请选择 binary 或 source')
      }
    })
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
    http_client: v.http_client || undefined,
    update_interval: hoursOption(v.update_interval.trim() || DEFAULT_RULE_SET_HOURS, original?.update_interval),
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
