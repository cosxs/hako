import { queryOptions } from '@tanstack/react-query'

import { dnsMapError } from '@/lib/address-conditions'
import { optionsText, parseOptions, type ClientOptions } from '@/lib/client-fields'
import { activeDnsServers, dnsServerDetour } from '@/lib/core'
import { conditionKeys, conditionText, MATCH_KEYS, MATCH_SOURCE, ruleSets, type ConditionOptions } from '@/lib/conditions'
import { dnsConfigServerChoices, names, nativeRuleUsers, resolveSection, ruleTree } from '@/lib/dns-rule-data'
import { headlessRulesError, headlessSummary, readHeadlessRules } from '@/lib/headless-rules'
import { deleteSections, durationField, findOutbound, findSubscription, list } from '@/lib/outbounds'
import { isGroup, label, type Profile, type Subscription } from '@/lib/policy'
import { routeAction, routeActionOptions, type RouteActionValues } from '@/lib/route-actions'
import { readRouteChild, routeMatches, subruleError, type MatchRule } from '@/lib/rule-matches'
import { addSection, applying, deleteOptions, flag, getConfig, order, setOptions, writeSection, type UciSection } from '@/lib/uci'

export { ruleSets }

export type RuleKind = 'standard' | 'logical'

export function ruleKind(section: UciSection): RuleKind {
  return section.type === 'logical' ? 'logical' : 'standard'
}

export function routeRules(profile: Profile) {
  return profile.sections.filter((section) => section['.type'] === 'route_rule')
}

// Existing profiles may still have these retired markers. Keep those rules editable.
const retiredRouteMarkers = new Set(['cn_site', 'cn_ip', 'private', 'reject_dot', 'reject_quic'])

export function routeBuiltin(section: UciSection | null) {
  const marker = section?.builtin
  return typeof marker === 'string' && !retiredRouteMarkers.has(marker) ? marker : ''
}

export const fixedRouteRules = [
  { marker: 'sniff', comment: '协议探测' },
  { marker: 'hijack_dns', comment: 'DNS 劫持' },
  { marker: 'mode_direct', comment: '直接连接' },
  { marker: 'mode_global', comment: '全局代理' },
]

export function fixedRouteRule(section: UciSection) {
  return fixedRouteRules.find((rule) => rule.marker === routeBuiltin(section))
}

function requireEditableRule(section: UciSection | null) {
  if (section && fixedRouteRule(section)) throw new Error('固定的内置路由规则不可修改')
}

export function subrulesOf(profile: Profile, rule: UciSection) {
  return rule.id ? profile.sections.filter((section) => section['.type'] === 'route_subrule' && section.rule === rule.id) : []
}

// the mode of a logical rule, and or or as sing-box has them
export function logicalMode(section: UciSection) {
  return section.mode === 'or' ? 'or' : 'and'
}

export function ruleText(profile: Profile, section: UciSection) {
  if (section.type !== 'logical') return conditionText(profile, section)
  const joiner = section.mode === 'or' ? ' OR ' : ' AND '
  const value = subrulesOf(profile, section)
    .map((sub) => {
      const child = readRouteChild(profile, sub)
      return child ? `(${routeMatches.matchSummary(child)})` : '(子规则格式错误)'
    })
    .join(joiner)
  return { type: `${section.invert === '1' ? 'not ' : ''}${logicalMode(section)}`, value }
}

export function outboundChoice(profile: Profile, subscriptions: Subscription[], section: UciSection) {
  const ref = typeof section.outbound === 'string' ? section.outbound : ''
  if (!ref) return ''
  return findOutbound(profile, ref)?.['.name'] ?? findSubscription(subscriptions, ref)?.name ?? ref
}

// DIRECT is a display alias for the built-in direct outbound only. Preserve
// the actual tags of policy groups and user-named outbounds.
function outboundLabel(section: UciSection) {
  const tag = label(section)
  return section.type === 'direct' && section.hidden === '1' && tag === 'Direct' ? 'DIRECT' : tag
}

export function outboundText(profile: Profile, subscriptions: Subscription[], choice: string) {
  const section = findOutbound(profile, choice)
  if (section) return outboundLabel(section)
  return findSubscription(subscriptions, choice)?.tag ?? choice
}

export type ChoiceGroup = { title: string; items: [string, string][] }

// A bypass may omit its fallback outbound. Only final can follow the first one.
export function outboundChoices(profile: Profile, subscriptions: Subscription[], current: string, target: 'rule' | 'final' | 'bypass' = 'rule'): ChoiceGroup[] {
  const outbounds = profile.outbounds.filter((section) => section.type !== 'shadowtls')
  const named = (sections: UciSection[]) => sections.map((section): [string, string] => [section['.name'], outboundLabel(section)])
  const groups: ChoiceGroup[] = [
    {
      title: '',
      items: named(outbounds.filter((section) => !isGroup(section) && section.hidden === '1')),
    },
    { title: '节点', items: named(outbounds.filter((section) => !isGroup(section) && section.hidden !== '1')) },
    { title: '策略组', items: named(outbounds.filter((section) => isGroup(section) && section.hidden !== '1')) },
    { title: '订阅', items: subscriptions.filter((sub) => sub.enabled).map((sub): [string, string] => [sub.name, sub.tag]) },
  ]
  if (current && !groups.some((group) => group.items.some(([value]) => value === current)))
    groups[0].items.unshift([current, outboundText(profile, subscriptions, current)])
  if (target === 'final') groups[0].items.unshift(['', '第一个出站'])
  if (target === 'bypass') groups[0].items.unshift(['', '不指定'])
  return groups.filter((group) => group.items.length)
}

export function routeActionTarget(profile: Profile, subscriptions: Subscription[], section: UciSection) {
  const action = routeAction(section)
  if (action === 'route' || action === 'bypass') {
    const choice = outboundChoice(profile, subscriptions, section)
    return choice ? outboundText(profile, subscriptions, choice) : ''
  }
  if (action === 'resolve') {
    if (!section.server) return '按 DNS 规则'
    const server = resolveSection(profile, 'dns_server', String(section.server))
    return server ? label(server) : String(section.server)
  }
  return ''
}

// the conditions a rule has no more
function clearedConditions(): ConditionOptions {
  return Object.fromEntries([...MATCH_KEYS, MATCH_SOURCE].map((key) => [key, '']))
}

// the inbounds of the device settings, which may name rule sets of the
// profile: the routes tun takes, or leaves, by rule sets
const INBOUND_RULE_SETS = ['route_address_set', 'route_exclude_address_set']

async function deviceInbounds() {
  const sections = await getConfig('hako').catch(() => [])
  return sections.filter((section) => section['.type'] === 'inbound')
}

export type RouteRuleValues = {
  mode: 'and' | 'or'
  conditions: ConditionOptions[]
  invert: boolean
  action: RouteActionValues
  comment: string
}

// A flat rule has one entry per field. Never overwrite a second row or
// turn the rows into logical subrules: sing-box combines each group itself.
export function standardMatchOptions(rows: ConditionOptions[]): ConditionOptions {
  const options = clearedConditions()
  const used = new Set<string>()
  for (const row of rows) {
    const keys = conditionKeys(row)
    if (keys.length !== 1) throw new Error('每一行需要一个匹配条件')
    const [key] = keys
    if (used.has(key)) throw new Error(`匹配条件 ${key} 重复，请在同一行中添加多个值`)
    used.add(key)
    options[key] = row[key]
    if (key === 'rule_set' && row[MATCH_SOURCE]) options[MATCH_SOURCE] = row[MATCH_SOURCE]
  }
  return options
}

function checkRouteConditions(profile: Profile, conditions: ConditionOptions[], logical = false) {
  const servers = dnsConfigServerChoices(profile)
  const sets = new Set(ruleSets(profile).filter((set) => set.enabled !== '0').map(label))
  if (logical && !conditions.some((row) => row.enabled !== '0')) throw new Error('逻辑规则至少需要一条启用的子规则')
  for (const [index, condition] of conditions.entries()) {
    if (!logical) {
      const error = dnsMapError(condition, servers)
      if (error) throw new Error(error)
      continue
    }
    if (condition.enabled === '0') continue
    const rule = readRouteChild(profile, condition)
    const prefix = `第 ${index + 1} 条子规则：`
    if (!rule) throw new Error(prefix + '格式错误，请检查配置')
    const error = subruleError(rule, routeMatches)
    if (error) throw new Error(prefix + error)
    for (const node of ruleTree(rule)) {
      const invalid = dnsMapError(node, servers)
      if (invalid) throw new Error(prefix + invalid)
      for (const ref of names(node.rule_set)) {
        if (!sets.has(ref)) throw new Error(prefix + `规则集 ${ref} 不存在或已停用`)
      }
    }
  }
}

// Reuse route slots when inserting or sorting so other anonymous sections
// (including DNS servers and subrules) keep their UCI names.
function orderedSections(profile: Profile, slots: Set<string>, names: string[]) {
  let i = 0
  const all = profile.sections.map((s) => slots.has(s['.name']) ? names[i++] : s['.name'])
  return all.concat(names.slice(i))
}

async function writeRouteRule(profile: Profile, section: UciSection | null, options: ConditionOptions, before?: string) {
  if (section) {
    if (section.builtin) options.builtin = routeBuiltin(section)
    await writeSection(profile.config, section, 'route_rule', options)
    return
  }
  // Named custom sections stay editable even when identical to a legacy default.
  const name = await writeSection(profile.config, null, 'route_rule', options, `route_rule_${Date.now()}`)
  if (!before) return
  const names = routeRules(profile).map((s) => s['.name'])
  const index = names.indexOf(before)
  if (index < 0) throw new Error('路由规则列表已变化，请刷新后重试')
  const slots = new Set(names)
  names.splice(index, 0, name)
  await order(profile.config, orderedSections(profile, slots, names))
}

export async function saveStandardRule(profile: Profile, section: UciSection | null, values: RouteRuleValues, before?: string) {
  requireEditableRule(section)
  const { config } = profile
  checkRouteConditions(profile, values.conditions)
  const action = routeActionOptions(values.action)
  const match = standardMatchOptions(values.conditions)
  await applying(config, async () => {
    const options = {
      ...match,
      type: '',
      mode: '',
      id: '',
      invert: values.invert ? '1' : '',
      comment: values.comment.trim(),
      ...action,
    }
    if (section) {
      const subrules = subrulesOf(profile, section)
      if (subrules.length) await deleteSections(profile, subrules, await deviceInbounds())
    }
    await writeRouteRule(profile, section, options, before)
  })
}

function newId(profile: Profile) {
  const taken = new Set(profile.sections.map((section) => section.id))
  for (;;) {
    const id = Math.random().toString(16).slice(2, 10)
    if (!taken.has(id)) return id
  }
}

// a logical rule saved, its conditions written again in their order
export async function saveLogicalRule(profile: Profile, section: UciSection | null, values: RouteRuleValues, before?: string) {
  requireEditableRule(section)
  const { config } = profile
  checkRouteConditions(profile, values.conditions, true)
  const action = routeActionOptions(values.action)
  await applying(config, async () => {
    const id = (section?.type === 'logical' && typeof section.id === 'string' && section.id) || newId(profile)
    if (section) {
      const subrules = subrulesOf(profile, section)
      if (subrules.length) await deleteSections(profile, subrules, await deviceInbounds())
    }
    await writeRouteRule(profile, section, {
      ...clearedConditions(),
      type: 'logical',
      mode: values.mode,
      invert: values.invert ? '1' : '',
      id,
      comment: values.comment.trim(),
      ...action,
    }, before)
    for (const condition of values.conditions) await addSection(config, 'route_subrule', { ...condition, rule: id })
  })
}

// a rule deleted with its conditions
export async function deleteRule(profile: Profile, section: UciSection) {
  requireEditableRule(section)
  await applying(profile.config, async () => {
    await deleteSections(profile, [section, ...subrulesOf(profile, section)], await deviceInbounds())
  })
}

// the rule sets: where a rule set is, as sing-box has them, and the format of
// a file, which sing-box needs to be told

export const RULE_SET_TYPES = { remote: '远程', local: '本地', inline: '内联' }
export type RuleSetType = keyof typeof RULE_SET_TYPES
export const RULE_SET_FORMATS = { '': '自动识别', binary: 'binary', source: 'source' }
const DEFAULT_RULE_SET_HOURS = '24'

export function validRuleSetHours(input: string) {
  const hours = input.trim()
  return !hours || (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(hours) && Number.isFinite(Number(hours)) && Number(hours) > 0)
}

function ruleSetInterval(input: string, previous?: string | string[]) {
  const hours = input.trim() || DEFAULT_RULE_SET_HOURS
  // Preserve the exact duration when an existing interval is a repeating fraction of an hour.
  if (typeof previous === 'string' && hours === durationField(previous, 'h')) return previous
  if (!validRuleSetHours(hours)) throw new Error('请填写大于 0 的小时数')
  return `${hours}h`
}

export function ruleSetType(set: UciSection): RuleSetType {
  // sing-box treats an omitted type as inline. New forms still start on remote.
  if (set.type == null || set.type === '') return 'inline'
  return typeof set.type === 'string' && Object.hasOwn(RULE_SET_TYPES, set.type) ? (set.type as RuleSetType) : 'local'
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
export function ruleSetFormat(set: UciSection) {
  if (ruleSetType(set) === 'inline') return ''
  return String(set.format || inferRuleSetFormat(ruleSetSource(set)) || '—')
}

// where a rule set is: its address, its path, or its rules
export function ruleSetSource(set: UciSection) {
  const type = ruleSetType(set)
  if (type === 'inline') return headlessSummary(set.rules)
  const value = type === 'remote' ? set.url : set.path
  return typeof value === 'string' ? value.replace(/\s+/g, ' ') : ''
}

export const inboundsQuery = queryOptions({
  queryKey: ['hako', 'inbounds'],
  queryFn: deviceInbounds,
})

// what uses a rule set, which keeps it from being deleted: the rules and the
// conditions naming it, the DNS rules, and the routes of tun
function nativeChildUsesSet(profile: Profile, section: UciSection, tag: string) {
  if (section['.type'] !== 'route_subrule' || !section.json) return false
  const child = readRouteChild(profile, section)
  return !child || ruleTree(child).some((node) => names(node.rule_set).includes(tag))
}

export function ruleSetUsers(profile: Profile, inbounds: UciSection[], set: UciSection) {
  const refers = (refs: string | string[] | undefined) => list(refs).some((ref) => ref === set['.name'] || ref === set.tag)
  const users: string[] = []
  let dns = nativeRuleUsers(profile, set)
  const rule = (section: UciSection) => {
    const text = ruleText(profile, section)
    return `规则：${section.comment || `${text.type} ${text.value}`}`
  }
  for (const section of profile.sections) {
    if (!refers(section.rule_set) && !nativeChildUsesSet(profile, section, label(set))) continue
    const type = section['.type']
    if (type === 'route_rule') users.push(rule(section))
    else if (type === 'route_subrule') {
      const logical = profile.sections.find((other) => other['.type'] === 'route_rule' && other.type === 'logical' && other.id === section.rule)
      users.push(logical ? rule(logical) : '逻辑规则的条件')
    } else if (type === 'dns_rule') dns++
  }
  if (dns) users.push(`DNS 规则 ${dns} 条`)
  for (const inbound of inbounds) {
    const name = inbound.type === 'tun' ? 'TUN' : label(inbound)
    if (refers(inbound.route_address_set)) users.push(`接管：${name} 接管的规则集`)
    if (refers(inbound.route_exclude_address_set)) users.push(`接管：${name} 绕过的规则集`)
  }
  // a logical rule naming it in more than one condition, once
  return [...new Set(users)]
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

export function ruleSetValues(section: UciSection | null): RuleSetValues {
  const text = (key: string) => typeof section?.[key] === 'string' ? section[key] : ''
  return {
    type: section ? ruleSetType(section) : 'remote',
    tag: text('tag'),
    format: text('format'),
    url: text('url'),
    initial_path: text('initial_path'),
    http_client: text('http_client'),
    update_interval: durationField(section?.update_interval, 'h') || DEFAULT_RULE_SET_HOURS,
    path: text('path'),
    rules: readHeadlessRules(section?.rules),
  }
}

// a rule set saved. What named it by its tag names it by its section then, so
// that a new tag leaves it as it is
export async function saveRuleSet(profile: Profile, section: UciSection | null, values: RuleSetValues) {
  const { config } = profile
  const tag = values.tag.trim()
  if (values.type === 'inline') {
    const error = headlessRulesError(values.rules)
    if (error) throw new Error(error)
  }
  if (section && label(section) !== tag && nativeRuleUsers(profile, section)) throw new Error('请先修改引用原标签的 DNS 规则')
  if (section && label(section) !== tag && profile.sections.some((child) => nativeChildUsesSet(profile, child, label(section)))) {
    throw new Error('请先修改引用原标签的路由子规则')
  }
  await applying(config, async () => {
    const remote = values.type === 'remote'
    const name = await writeSection(
      config,
      section,
      'rule_set',
      {
        tag,
        type: values.type,
        format: values.type === 'inline' ? '' : values.format,
        url: remote ? values.url.trim() : '',
        path: values.type === 'local' ? values.path.trim() : '',
        rules: values.type === 'inline' ? JSON.stringify(values.rules) : '',
        initial_path: remote ? values.initial_path.trim() : '',
        http_client: remote ? values.http_client : '',
        update_interval: remote ? ruleSetInterval(values.update_interval, section?.update_interval) : '',
      },
      `rule_set_${Date.now()}`,
    )

    const old = typeof section?.tag === 'string' ? section.tag : ''
    if (!old || old === tag) return
    const renamed = (refs: string | string[] | undefined) => list(refs).map((ref) => (ref === old ? name : ref))
    for (const other of profile.sections)
      if (['route_rule', 'route_subrule', 'dns_rule'].includes(other['.type']) && list(other.rule_set).includes(old))
        await setOptions(config, other['.name'], { rule_set: renamed(other.rule_set) })
    for (const inbound of await deviceInbounds())
      for (const key of INBOUND_RULE_SETS) if (list(inbound[key]).includes(old)) await setOptions('hako', inbound['.name'], { [key]: renamed(inbound[key]) })
  })
}

// a rule set nothing uses deleted
export async function deleteRuleSet(profile: Profile, section: UciSection) {
  await applying(profile.config, async () => {
    const inbounds = await deviceInbounds()
    if (ruleSetUsers(profile, inbounds, section).length) throw new Error('规则集仍在使用')
    await deleteSections(profile, [section], inbounds)
  })
}

export async function setRuleEnabled(profile: Profile, section: UciSection, enabled: boolean) {
  requireEditableRule(section)
  await applying(profile.config, async () => {
    if (enabled) await deleteOptions(profile.config, section['.name'], ['enabled'])
    else await setOptions(profile.config, section['.name'], { enabled: '0' })
  })
}

// the rules in a new order, in the places they had among the sections
export async function reorderRules(profile: Profile, custom: UciSection[], names: string[]) {
  custom.forEach(requireEditableRule)
  const slots = new Set(custom.map((section) => section['.name']))
  if (names.length !== slots.size || new Set(names).size !== slots.size || names.some((id) => !slots.has(id))) {
    throw new Error('路由规则列表已变化，请重新排序')
  }
  await applying(profile.config, () => order(profile.config, orderedSections(profile, slots, names)))
}

export function routeSection(profile: Profile) {
  return profile.sections.find((section) => section['.type'] === 'route')
}

// the fields of the route besides its rules and rule sets that a router has
// a use for, in the order of sing-box. auto_detect_interface, which the
// takeover needs, the generator always turns on
export type RouteValues = {
  // the outbound of what matches no rule
  final: string
  findProcess: boolean
  // the MAC address and host name of LAN devices, in the log
  findNeighbor: boolean
  leaseFiles: string[]
  // empty for the first http client
  httpClient: string
  domainResolver: string
  resolverFields: ClientOptions | null
}

export function routeValues(profile: Profile, subscriptions: Subscription[]): RouteValues {
  const route = routeSection(profile)
  return {
    final: finalChoice(profile, subscriptions),
    findProcess: flag(route?.find_process),
    findNeighbor: flag(route?.find_neighbor),
    leaseFiles: list(route?.dhcp_lease_files),
    httpClient: typeof route?.default_http_client === 'string' ? route.default_http_client : '',
    domainResolver: typeof route?.default_domain_resolver === 'string' ? route.default_domain_resolver : '',
    resolverFields: parseOptions(String(route?.default_domain_resolver_fields ?? '')),
  }
}

export async function saveRoute(profile: Profile, values: RouteValues) {
  const { config } = profile
  if (!values.resolverFields) throw new Error('默认域名解析器配置格式错误')
  // Keep the server as a UCI reference. A resolver with no overrides stays a tag.
  const resolver = { ...values.resolverFields }
  delete resolver.server
  if (!resolver.disable_cache) delete resolver.disable_cache
  if (!resolver.disable_optimistic_cache) delete resolver.disable_optimistic_cache
  if (typeof resolver.timeout === 'string') resolver.timeout = resolver.timeout.trim() || undefined
  await applying(config, async () => {
    await writeSection(
      config,
      routeSection(profile) ?? null,
      'route',
      {
        final: values.final,
        find_process: values.findProcess ? '1' : '',
        find_neighbor: values.findNeighbor ? '1' : '',
        dhcp_lease_files: values.leaseFiles.flatMap((row) => row.split(/[\s,]+/)).filter(Boolean),
        default_http_client: values.httpClient,
        default_domain_resolver: values.domainResolver,
        default_domain_resolver_fields: values.domainResolver ? optionsText(resolver) : '',
      },
      'route',
    )
  })
}

export function finalChoice(profile: Profile, subscriptions: Subscription[]) {
  const ref = String(routeSection(profile)?.final ?? '')
  if (!ref) return ''
  return findOutbound(profile, ref)?.['.name'] ?? findSubscription(subscriptions, ref)?.name ?? ref
}

export function httpClients(profile: Profile) {
  return profile.sections.filter((section) => section['.type'] === 'http_client')
}

// the DNS servers that may resolve the domains of the outbounds: direct, as
// the nodes are not up yet, and not fakeip
export function domainResolvers(profile: Profile) {
  return activeDnsServers(profile).filter((section) => section.type !== 'fakeip' && !dnsServerDetour(profile, section))
}
