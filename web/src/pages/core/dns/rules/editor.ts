import { z } from 'zod'

import { dnsMapError, DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { conditionGroups, ruleSets } from '@/lib/conditions'
import { list } from '@/lib/config'
import { dnsConfigServerChoices, dnsServers } from '@/lib/dns-choices'
import { parseRcode, RCODE_ERROR } from '@/lib/dns-rcode'
import { duration } from '@/lib/duration'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { childrenOf, createMatches } from '@/lib/rule-matches'
import { ruleTree } from '@/lib/rule-references'
import type { DnsRow, DnsRule } from '@/pages/core/dns/rules/config'

const DNS_GROUPS = [
  ['query_type', 'query_client_subnet', 'query_dnssec', 'preferred_by', ...DNS_SERVER_MAPS],
  ['match_response', 'response_rcode', 'response_answer', 'response_ns', 'response_extra', 'ip_accept_any'],
  ...conditionGroups('dns'),
]
export const DNS_ACTIONS = ['route', 'evaluate', 'respond', 'route-options', 'reject', 'predefined']
export const RECORD_FIELDS = ['answer', 'ns', 'extra']
export const SWITCH_FIELDS = ['disable_cache', 'disable_optimistic_cache', 'remove_client_subnet', 'speculative', 'race', 'no_drop']
const routeOptions = ['timeout', 'disable_cache', 'disable_optimistic_cache', 'rewrite_ttl', 'client_subnet', 'remove_client_subnet']
const fields: Record<string, string[]> = {
  route: ['server', ...routeOptions, 'speculative', 'race'],
  evaluate: ['server', 'tag', ...routeOptions, 'speculative'],
  respond: ['race'],
  'route-options': routeOptions,
  reject: ['method', 'no_drop', 'race'],
  predefined: ['rcode', ...RECORD_FIELDS, 'race'],
}
const actionKeys = new Set(['action', 'strategy', ...Object.values(fields).flat()])
export const actionOf = (rule: DnsRule) => String(rule.action || 'route')
export const actionFields = (rule: DnsRule) => fields[actionOf(rule)] ?? []

export function changeAction(rule: DnsRule, action: string) {
  const next: DnsRule = { ...rule, action }
  for (const key of actionKeys) {
    if (key !== 'action' && !fields[action].includes(key)) delete next[key]
  }
  return next
}

export function responseChoices(rows: DnsRow[]) {
  const choices: Record<string, string> = Object.create(null)
  for (const { enabled, rule } of rows) {
    if (!enabled || actionOf(rule) !== 'evaluate') continue
    if (rule.tag) choices['tag:' + rule.tag] = String(rule.tag)
    else choices.true = 'true（最近一次未命名的预查询）'
  }
  return choices
}

export const dnsMatches = createMatches(DNS_GROUPS, actionKeys)
export const { matchRows, matchSummary, unhandledFields } = dnsMatches

const subnet = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
const responses = ['response_rcode', 'response_answer', 'response_ns', 'response_extra']
const addressFields = ['ip_cidr', 'ip_is_private', 'ip_accept_any']

export function dnsRowError(rule: DnsRule) {
  const action = actionOf(rule)
  if (!DNS_ACTIONS.includes(action)) return '不支持的 DNS 动作'
  if (rule.rcode != null && parseRcode(rule.rcode) === undefined) return RCODE_ERROR
  if (['route', 'evaluate'].includes(action) && !rule.server) return '请选择 DNS 服务器'
  if (action === 'route-options' && !routeOptions.some((key) => rule[key] != null && rule[key] !== false && rule[key] !== '')) return '请至少设置一项查询参数'
  if (rule.timeout && (!duration.test(String(rule.timeout)) || String(rule.timeout).startsWith('-'))) return 'timeout 需要带单位的时间，如 2s'
  if (rule.rewrite_ttl != null && (!/^\d+$/.test(String(rule.rewrite_ttl)) || Number(rule.rewrite_ttl) > 4294967295)) return 'rewrite_ttl 应为 0 到 4294967295 的整数'
  if (rule.client_subnet && !subnet.safeParse(rule.client_subnet).success) return 'client_subnet 需要 IP 地址或 CIDR 前缀'
  if (rule.client_subnet && rule.remove_client_subnet) return 'client_subnet 与 remove_client_subnet 不能同时设置'
  if (rule.race && rule.speculative) return 'race 与 speculative 不能同时开启'
  if (rule.race && !ruleTree(rule).some((r) => r.match_response)) return '开启 race 需要 match_response'
  if (rule.method === 'drop' && rule.no_drop) return 'drop 不能同时开启 no_drop'
  for (const child of ruleTree(rule)) {
    if (child.response_rcode != null && parseRcode(child.response_rcode) === undefined) return RCODE_ERROR
    if (child.type === 'logical' && !childrenOf(child).length) return '逻辑规则至少需要一条子规则'
    if (!child.match_response && responses.some((key) => child[key] != null)) return '匹配响应记录需要添加 match_response'
  }
}

// Check the proposed order before writing anything, including on drag, disable
// and delete. A true match_response can only use an earlier untagged evaluation.
export function dnsRulesError(profile: Profile, rows: DnsRow[]) {
  const servers = new Set(dnsServers(profile).map(label))
  const configServers = dnsConfigServerChoices(profile)
  const sets = new Set(ruleSets(profile).filter((set) => set.extra.enabled).map(label))
  const tags = new Set<string>()
  const evaluating = rows.some((row) => row.enabled && actionOf(row.rule) === 'evaluate')
  let unnamed = false
  for (const [index, { enabled, rule }] of rows.entries()) {
    if (!enabled) continue
    const prefix = `第 ${index + 1} 条 DNS 规则：`
    const error = dnsRowError(rule)
    if (error) return prefix + error
    const action = actionOf(rule)
    if (rule.server && !servers.has(String(rule.server))) return prefix + `服务器 ${rule.server} 不存在或已停用`
    const nodes = ruleTree(rule)
    for (const child of nodes) {
      const ref = child.match_response
      if (ref === true && !unnamed) return prefix + '前面需要启用一条未命名的 evaluate 规则'
      if (typeof ref === 'string' && !tags.has(ref)) return prefix + `前面缺少标签为 ${ref} 的 evaluate 规则`
      if (evaluating && !ref && addressFields.some((key) => child[key])) return prefix + '匹配响应 IP 需要 match_response'
      for (const name of list(child.rule_set)) if (!sets.has(name)) return prefix + `规则集 ${name} 不存在或已停用`
      for (const name of list(child.preferred_by)) {
        if (!Object.hasOwn(configServers, name)) return prefix + `DNS 服务器 ${name} 不可用或不支持 preferred_by`
      }
      const mapError = dnsMapError(child, configServers)
      if (mapError) return prefix + mapError
    }
    if (action === 'respond' && !unnamed && !nodes.some((node) => node.match_response)) return prefix + 'respond 需要前序 evaluate 的响应'
    if (action === 'evaluate') {
      if (!rule.tag) unnamed = true
      else if (tags.has(String(rule.tag))) return prefix + `预查询标签 ${rule.tag} 已被使用`
      else tags.add(String(rule.tag))
    }
  }
}
