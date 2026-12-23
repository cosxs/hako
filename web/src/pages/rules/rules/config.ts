import { referenceLabel, referenceTag } from '@/lib/outbound-reference'
import { dnsMapError } from '@/lib/address-conditions'
import type { ClientOptions } from '@/lib/client-fields'
import { conditionKeys, ruleSets, type ConditionOptions } from '@/lib/conditions'
import { addItem, deleteItem, editItem, itemsOf, list, setExtra } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { dnsConfigServerChoices } from '@/lib/dns-choices'
import { endpointChoices, label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { routeAction, routeActionErrors, routeActionOptions, routeActionValues, type RouteActionValues } from '@/lib/route-actions'
import { childrenOf, routeMatches, subruleError, type RouteItem, type RuleKind } from '@/lib/rule-matches'
import { ruleTree } from '@/lib/rule-references'
import { request } from '@/api/client'
import { initialRuleOutbound } from '@/pages/rules/choices'

export function ruleKind(item: RouteItem): RuleKind {
  return item.value.type === 'logical' ? 'logical' : 'standard'
}

function requireEditableRule(item: RouteItem) {
  if (item.extra.builtin) throw new Error('固定的内置路由规则不可修改')
}

export function routeActionTarget(item: RouteItem) {
  const action = routeAction(item)
  if (action === 'route' || action === 'bypass') return referenceLabel(item.value.outbound ?? '')
  return action === 'resolve' ? item.value.server || '按 DNS 规则' : ''
}

export type RouteRuleValues = {
  mode: 'and' | 'or'
  conditions: ConditionOptions[]
  invert: boolean
  action: RouteActionValues
}

export function ruleValues(profile: Profile, item: RouteItem | null): RouteRuleValues {
  const v = item?.value
  const outbound = v ? v.outbound ?? '' : initialRuleOutbound(profile)
  return {
    mode: v?.mode === 'or' ? 'or' : 'and',
    invert: !!v?.invert,
    action: routeActionValues(item, outbound),
    conditions: !v ? [] : v.type === 'logical' ? childrenOf(v) : routeMatches.matchRows(v),
  }
}

function checkConditions(profile: Profile, rows: ConditionOptions[], logical: boolean) {
  const servers = dnsConfigServerChoices(profile)
  const endpoints = endpointChoices(profile)
  const sets = new Set(ruleSets(profile).filter(set => set.extra.enabled).map(label))
  const seen = new Set<string>()
  if (logical && !rows.length) throw new Error('逻辑规则至少需要一条子规则')
  for (const [index, row] of rows.entries()) {
    if (logical) {
      const error = subruleError(row, routeMatches)
      if (error) throw new Error(`第 ${index + 1} 条子规则：${error}`)
    } else {
      const keys = conditionKeys(row)
      if (keys.length !== 1) throw new Error('每一行需要一个匹配条件')
      if (seen.has(keys[0])) throw new Error(`匹配条件 ${keys[0]} 重复，请在同一行中添加多个值`)
      seen.add(keys[0])
    }
    for (const node of ruleTree(row)) {
      const error = dnsMapError(node, servers)
      if (error) throw new Error(error)
      for (const tag of list(node.preferred_by))
        if (!Object.hasOwn(endpoints, tag)) throw new Error('端点 ' + tag + ' 不存在、已停用或不支持 preferred_by')
      for (const tag of list(node.rule_set)) if (!sets.has(tag)) throw new Error(`规则集 ${tag} 不存在或已停用`)
    }
  }
}

function ruleOptions(kind: RuleKind, draft: RouteRuleValues, saved: RouteItem | null) {
  const match: ClientOptions = {}
  if (kind === 'logical') Object.assign(match, { type: 'logical', mode: draft.mode, rules: draft.conditions })
  else for (const row of draft.conditions) Object.assign(match, row)
  return { ...match, invert: draft.invert || undefined, ...routeActionOptions(draft.action, saved?.value) }
}

export function saveRule(profile: Profile, item: RouteItem | null, kind: RuleKind, values: RouteRuleValues) {
  if (item) requireEditableRule(item)
  checkConditions(profile, values.conditions, kind === 'logical')
  const error = Object.values(routeActionErrors(values.action))[0]
  if (error) throw new Error(error)
  const next = ruleOptions(kind, values, item)
  if (item) {
    const previous = ruleValues(profile, item)
    return applyEdits(profile, editItem(item, ruleOptions(kind, previous, item), next))
  }
  return applyEdits(profile, addItem('route_rule', next))
}

export function deleteRule(profile: Profile, item: RouteItem) {
  requireEditableRule(item)
  return applyEdits(profile, deleteItem(item))
}

export function setRuleEnabled(profile: Profile, item: RouteItem, enabled: boolean) {
  requireEditableRule(item)
  return applyEdits(profile, setExtra(item, { enabled }))
}

export function reorderRules(profile: Profile, custom: RouteItem[], ids: string[]) {
  custom.forEach(requireEditableRule)
  const slots = new Set(custom.map(item => item.id))
  if (ids.length !== slots.size || new Set(ids).size !== slots.size || ids.some(id => !slots.has(id)))
    throw new Error('路由规则列表已变化，请重新排序')
  return applyEdits(profile, { action: 'order', kind: 'route_rule', ids })
}

type RouteDefaults = { rules: RouteItem[] }

export async function loadRouteDefaults(signal?: AbortSignal): Promise<RouteDefaults> {
  const { items } = await request<{ items?: RouteItem[] }>('config_defaults', { kind: 'route_rule' }, { signal })
  if (!items?.length) throw new Error('无法读取 Hako 默认模板')
  return { rules: items }
}

// The snapshot contains the authoritative execution order and built-in flags.
export function splitRouteRules(profile: Profile) {
  const all = itemsOf(profile, 'route_rule')
  return { builtin: all.filter(item => item.extra.builtin), custom: all.filter(item => !item.extra.builtin) }
}

export function routeDefaultsProblem(profile: Profile, defaults: RouteDefaults) {
  const active = (kind: 'outbound' | 'rule_set' | 'dns_server', tag: string) =>
    itemsOf(profile, kind).some(item => item.extra.enabled && label(item) === tag)
  for (const { value } of defaults.rules) {
    if (value.outbound && !active('outbound', referenceTag(value.outbound))) return `出站 ${referenceLabel(value.outbound)} 不存在或已停用`
    if (value.server && !active('dns_server', value.server)) return `DNS 服务器 ${value.server} 不存在或已停用`
    for (const tag of list(value.rule_set)) if (!active('rule_set', tag)) return `规则集 ${tag} 不存在或已停用`
  }
}

export function replaceRouteRules(profile: Profile, defaults: RouteDefaults) {
  const error = routeDefaultsProblem(profile, defaults)
  if (error) throw new Error(error)
  return applyEdits(profile, { action: 'restore', kind: 'route_rule' })
}
