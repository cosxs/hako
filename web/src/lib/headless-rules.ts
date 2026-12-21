import { isObject } from '@/lib/client-fields'
import { createMatches, subruleError, type MatchRule } from '@/lib/rule-matches'

// Headless rules have their own field set. They cannot contain actions or
// references to other rule sets.
const groups = [
  ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex'],
  ['ip_cidr', 'source_ip_cidr'],
  ['port', 'port_range', 'source_port', 'source_port_range'],
  ['network', 'query_type'],
  ['process_name', 'process_path', 'process_path_regex'],
  ['default_interface_address'],
]
export const headlessMatches = createMatches(groups, new Set())

// Preserve imported platform-specific fields without offering them in the menu.
const defaultKeys = new Set([
  'type', 'invert', ...groups.flat(), 'package_name', 'package_name_regex', 'network_type',
  'network_is_expensive', 'network_is_constrained', 'network_interface_address', 'wifi_ssid', 'wifi_bssid',
])
const logicalKeys = new Set(['type', 'mode', 'rules', 'invert'])

function isHeadlessRule(value: unknown): value is MatchRule {
  if (!isObject(value) || (value.invert != null && typeof value.invert !== 'boolean')) return false
  if (value.type === 'logical') {
    return Object.keys(value).every((key) => logicalKeys.has(key)) && Array.isArray(value.rules) && value.rules.every(isHeadlessRule)
  }
  return (!value.type || value.type === 'default') && Object.keys(value).every((key) => defaultKeys.has(key))
}

// generate.uc accepts both a single rule and an array. Never treat a failed
// import as an empty rule set that could overwrite the original.
export function readHeadlessRules(raw: unknown): MatchRule[] | null {
  if (raw == null || raw === '') return []
  if (typeof raw !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(raw)
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows.every(isHeadlessRule) ? rows : null
  } catch {
    return null
  }
}

export function headlessRulesError(rules: MatchRule[] | null) {
  if (!rules) return '无法读取无头规则，请检查原配置。原有内容已保留。'
  if (!rules.length) return '请至少添加一条无头规则'
  for (const [index, rule] of rules.entries()) {
    const error = isHeadlessRule(rule) ? subruleError(rule, headlessMatches) : '无头规则格式错误'
    if (error) return `第 ${index + 1} 条规则：${error}`
  }
}

export function headlessSummary(raw: unknown) {
  const rules = readHeadlessRules(raw)
  if (!rules) return '无头规则格式错误'
  if (!rules.length) return '暂无无头规则'
  return `${rules.length} 条规则 · ${rules.map(headlessMatches.matchSummary).join(' ｜ ')}`
}
