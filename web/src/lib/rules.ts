import { dnsMapError } from '@/lib/address-conditions'
import { isObject, type ClientOptions } from '@/lib/client-fields'
import { conditionKeys, conditionText, ruleSets, type ConditionOptions } from '@/lib/conditions'
import { addItem, applyEdits, deleteItem, editItem, first, itemsOf, list, setExtra, singletonEdit, type Item } from '@/lib/config'
import { dnsConfigServerChoices } from '@/lib/dns-choices'
import type { GroupState } from '@/lib/groups'
import { isGroup, label, type OutboundItem, type Profile } from '@/lib/policy'
import { routeAction, routeActionErrors, routeActionOptions, routeActionValues, type RouteActionValues } from '@/lib/route-actions'
import { childrenOf, routeMatches, subruleError } from '@/lib/rule-matches'
import { ruleTree } from '@/lib/rule-references'
import { routingMarkError } from '@/lib/socket'
import type { ConfigValues } from '@/sing-box/config'

export type RuleKind = 'standard' | 'logical'
export type RouteItem = Item<'route_rule'>

export function ruleKind(item: RouteItem): RuleKind {
  return item.value.type === 'logical' ? 'logical' : 'standard'
}

export function routeRules(profile: Profile) {
  return itemsOf(profile, 'route_rule')
}

export const fixedRouteRules = ['sniff', 'hijack_dns', 'mode_direct', 'mode_global']

export function fixedRouteRule(item: RouteItem) {
  return fixedRouteRules.includes(item.extra.builtin ?? '')
}

function requireEditableRule(item: RouteItem) {
  if (fixedRouteRule(item)) throw new Error('固定的内置路由规则不可修改')
}

export function ruleText({ value }: RouteItem) {
  if (value.type !== 'logical') return conditionText(value, true)
  const mode = value.mode === 'or' ? 'or' : 'and'
  const parts = childrenOf(value).map(child => '(' + routeMatches.matchSummary(child, true) + ')')
  return { type: (value.invert ? 'not ' : '') + mode, value: parts.join(mode === 'or' ? ' OR ' : ' AND ') }
}

type ChoiceGroup = { title: string; items: [string, string][] }

// The generator skips disabled outbounds and groups still waiting for their first subscription.
function activeOutbound(item: OutboundItem, state?: GroupState) {
  return item.extra.enabled && (!item.extra.policy_path || !state || Object.hasOwn(state.members, item.id))
}

// This is a placeholder only. Selecting the same tag explicitly must still write route.final.
export function implicitFinalLabel(profile: Profile, state?: GroupState) {
  const first = profile.outbounds.find(item => activeOutbound(item, state))?.value
  return first ? first.tag || first.type : '直连（未配置出站）'
}

export function outboundChoices(profile: Profile, state?: GroupState, allowEmpty = false): ChoiceGroup[] {
  const builtin: ChoiceGroup = { title: '', items: [] }
  const nodes: ChoiceGroup = { title: '节点', items: [] }
  const groups: ChoiceGroup = { title: '策略组', items: [] }
  if (allowEmpty) builtin.items.push(['', '不指定'])
  for (const item of profile.outbounds) {
    const { tag, type } = item.value
    if (!tag || type === 'shadowtls' || !activeOutbound(item, state)) continue
    if (isGroup(item)) groups.items.push([tag, tag])
    else if (item.extra.hidden) builtin.items.push([tag, tag])
    else nodes.items.push([tag, tag])
  }
  // Subscription references use the final tag, including the configured prefix.
  for (const source of Object.values(state?.nodes ?? {}))
    for (const { tag } of source) nodes.items.push([tag, tag])
  return [builtin, nodes, groups].filter(group => group.items.length)
}

export function initialRuleOutbound(profile: Profile) {
  return outboundChoices(profile)[0]?.items[0]?.[0] ?? ''
}

export function routeActionTarget(item: RouteItem) {
  const action = routeAction(item)
  if (action === 'route' || action === 'bypass') return item.value.outbound ?? ''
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
  if (item) {
    const previous = ruleValues(profile, item)
    return applyEdits(profile, editItem(item, ruleOptions(kind, previous), next))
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

export type RouteAdvancedValues = {
  autoDetectInterface: boolean
  defaultInterface: string
  defaultMark: string
  findProcess: boolean
  findNeighbor: boolean
  leaseFiles: string[]
}

export function routeAdvancedErrors(values: RouteAdvancedValues) {
  const errors: Record<string, string> = {}
  const markError = routingMarkError(values.defaultMark)
  if (markError) errors.defaultMark = markError
  if (values.leaseFiles.some(row => row.trim() && !row.trim().startsWith('/'))) {
    errors.leaseFiles = '请每行填写一个绝对路径'
  }
  return errors
}

export type RouteValues = RouteAdvancedValues & {
  final: string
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
    autoDetectInterface: v?.auto_detect_interface ?? false,
    defaultInterface: v?.default_interface ?? '',
    defaultMark: String(v?.default_mark ?? ''),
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
  const files = v.leaseFiles.map(row => row.trim()).filter(Boolean)
  const mark = v.defaultMark.trim()
  return {
    final: v.final || undefined,
    auto_detect_interface: v.autoDetectInterface,
    default_interface: v.defaultInterface.trim() || undefined,
    default_mark: /^\d+$/.test(mark) ? Number(mark) : mark || undefined,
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

export function routeHttpClientChoices(profile: Profile) {
  const clients = itemsOf(profile, 'http_client').filter(client => client.extra.enabled)
  const tags = clients.flatMap(({ value }) => value.tag ? [value.tag] : [])
  return {
    items: Object.fromEntries(tags.map(tag => [tag, tag])),
    inherited: first(profile, 'route')?.value.default_http_client || clients[0]?.value.tag || '',
    disabled: !tags.length,
    placeholder: clients.length ? clients[0].value.tag || '未命名 HTTP 客户端' : '未定义 HTTP 客户端',
  }
}
