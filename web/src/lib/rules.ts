import { dnsMapError } from '@/lib/address-conditions'
import { isObject, type ClientOptions } from '@/lib/client-fields'
import { conditionKeys, conditionText, ruleSets, type ConditionOptions } from '@/lib/conditions'
import { addItem, applyEdits, deleteItem, editItem, first, itemsOf, list, setExtra, type Item } from '@/lib/config'
import { singletonEdit } from '@/lib/core'
import { activeDnsServers } from '@/lib/dns'
import { dnsConfigServerChoices, ruleTree } from '@/lib/dns-rule-data'
import { findOutbound } from '@/lib/outbounds'
import { isGroup, label, type OutboundItem, type Profile } from '@/lib/policy'
import { routeAction, routeActionErrors, routeActionOptions, routeActionValues, type RouteActionValues } from '@/lib/route-actions'
import { childrenOf, routeMatches, subruleError } from '@/lib/rule-matches'
import type { ConfigValues } from '@/sing-box/config'

export type RuleKind = 'standard' | 'logical'
export type RouteItem = Item<'route_rule'>

export function ruleKind(item: RouteItem): RuleKind {
  return item.value.type === 'logical' ? 'logical' : 'standard'
}

export function routeRules(profile: Profile) {
  return itemsOf(profile, 'route_rule')
}

export const fixedRouteRules = [
  { marker: 'sniff', comment: '协议探测' },
  { marker: 'hijack_dns', comment: 'DNS 劫持' },
  { marker: 'mode_direct', comment: '直接连接' },
  { marker: 'mode_global', comment: '全局代理' },
]

export function fixedRouteRule(item: RouteItem) {
  return fixedRouteRules.find(rule => rule.marker === item.extra.builtin)
}

function requireEditableRule(item: RouteItem) {
  if (fixedRouteRule(item)) throw new Error('固定的内置路由规则不可修改')
}

export function ruleText({ value }: RouteItem) {
  if (value.type !== 'logical') return conditionText(value)
  const mode = value.mode === 'or' ? 'or' : 'and'
  const parts = childrenOf(value).map(child => '(' + routeMatches.matchSummary(child) + ')')
  return { type: (value.invert ? 'not ' : '') + mode, value: parts.join(mode === 'or' ? ' OR ' : ' AND ') }
}

function outboundLabel(item: OutboundItem) {
  const tag = label(item)
  return item.value.type === 'direct' && item.extra.hidden && tag === 'Direct' ? 'DIRECT' : tag
}

export function outboundText(profile: Profile, choice: string) {
  const item = findOutbound(profile, choice)
  return item ? outboundLabel(item) : choice
}

export type ChoiceGroup = { title: string; items: [string, string][] }

export function outboundChoices(profile: Profile, current: string, target: 'rule' | 'final' | 'bypass' = 'rule'): ChoiceGroup[] {
  const outbounds = profile.outbounds.filter(item => item.value.type !== 'shadowtls')
  const named = (items: OutboundItem[]) => items.map((item): [string, string] => [label(item), outboundLabel(item)])
  const groups: ChoiceGroup[] = [
    { title: '', items: named(outbounds.filter(s => !isGroup(s) && s.extra.hidden)) },
    { title: '节点', items: named(outbounds.filter(s => !isGroup(s) && !s.extra.hidden && s.extra.enabled)) },
    { title: '策略组', items: named(outbounds.filter(s => isGroup(s) && s.id !== 'global' && s.extra.enabled)) },
  ]
  if (current && !groups.some(group => group.items.some(([value]) => value === current)))
    groups[0].items.unshift([current, outboundText(profile, current)])
  if (target === 'final') groups[0].items.unshift(['', '第一个出站'])
  if (target === 'bypass') groups[0].items.unshift(['', '不指定'])
  return groups.filter(group => group.items.length)
}

export function routeActionTarget(profile: Profile, item: RouteItem) {
  const action = routeAction(item)
  if (action === 'route' || action === 'bypass') return outboundText(profile, item.value.outbound ?? '')
  return action === 'resolve' ? item.value.server || '按 DNS 规则' : ''
}

export type RouteRuleValues = {
  mode: 'and' | 'or'
  conditions: ConditionOptions[]
  invert: boolean
  action: RouteActionValues
  comment: string
}

export function ruleValues(profile: Profile, item: RouteItem | null): RouteRuleValues {
  const v = item?.value
  const outbound = v ? v.outbound ?? '' : outboundChoices(profile, '')[0]?.items[0]?.[0] ?? ''
  return {
    mode: v?.mode === 'or' ? 'or' : 'and',
    invert: !!v?.invert,
    action: routeActionValues(item, outbound),
    comment: item?.extra.comment ?? '',
    conditions: !v ? [] : v.type === 'logical' ? childrenOf(v) : routeMatches.matchRows(v),
  }
}

function checkConditions(profile: Profile, rows: ConditionOptions[], logical: boolean) {
  const servers = dnsConfigServerChoices(profile)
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
      for (const tag of list(node.rule_set)) if (!sets.has(tag)) throw new Error(`规则集 ${tag} 不存在或已停用`)
    }
  }
}

function ruleOptions(kind: RuleKind, draft: RouteRuleValues) {
  const match: ClientOptions = {}
  if (kind === 'logical') Object.assign(match, { type: 'logical', mode: draft.mode, rules: draft.conditions })
  else for (const row of draft.conditions) Object.assign(match, row)
  return { ...match, invert: draft.invert || undefined, ...routeActionOptions(draft.action) }
}

export function saveRule(profile: Profile, item: RouteItem | null, kind: RuleKind, values: RouteRuleValues) {
  if (item) requireEditableRule(item)
  checkConditions(profile, values.conditions, kind === 'logical')
  const error = Object.values(routeActionErrors(values.action))[0]
  if (error) throw new Error(error)
  const next = ruleOptions(kind, values)
  const comment = values.comment.trim()
  if (item) {
    const previous = ruleValues(profile, item)
    return applyEdits(profile, editItem(item, ruleOptions(kind, previous), next,
      comment === previous.comment ? undefined : { comment }))
  }
  return applyEdits(profile, addItem('route_rule', next, { comment }))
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

export type RouteValues = {
  final: string
  findProcess: boolean
  findNeighbor: boolean
  leaseFiles: string[]
  httpClient: string
  domainResolver: string
  resolverFields: ClientOptions
}

export function routeValues(profile: Profile): RouteValues {
  const v = first(profile, 'route')?.value
  const resolver = v?.default_domain_resolver
  const { server, ...resolverFields } = isObject(resolver) ? resolver : { server: resolver }
  return {
    final: v?.final ?? '',
    findProcess: !!v?.find_process,
    findNeighbor: !!v?.find_neighbor,
    leaseFiles: list(v?.dhcp_lease_files),
    httpClient: v?.default_http_client ?? '',
    domainResolver: server ?? '',
    resolverFields,
  }
}

function routeOptions(v: RouteValues): ConfigValues['route'] {
  const resolver = { ...v.resolverFields }
  if (!resolver.disable_cache) delete resolver.disable_cache
  if (!resolver.disable_optimistic_cache) delete resolver.disable_optimistic_cache
  if (typeof resolver.timeout === 'string' && !resolver.timeout.trim()) delete resolver.timeout
  const files = v.leaseFiles.flatMap(row => row.split(/[\s,]+/)).filter(Boolean)
  return {
    final: v.final || undefined,
    find_process: v.findProcess || undefined,
    find_neighbor: v.findNeighbor || undefined,
    dhcp_lease_files: files.length ? files : undefined,
    default_http_client: v.httpClient || undefined,
    default_domain_resolver: !v.domainResolver ? undefined : Object.keys(resolver).length
      ? { ...resolver, server: v.domainResolver } : v.domainResolver,
  }
}

export function saveRoute(profile: Profile, values: RouteValues) {
  return applyEdits(profile, singletonEdit(profile, 'route', routeOptions(routeValues(profile)), routeOptions(values)))
}

export function httpClients(profile: Profile) {
  return itemsOf(profile, 'http_client')
}

export function domainResolvers(profile: Profile) {
  return activeDnsServers(profile).filter(s => s.value.type !== 'fakeip' && !s.value.detour)
}
