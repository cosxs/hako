import { addressSummary } from '@/lib/address-conditions'
import { isObject } from '@/lib/client-fields'
import { CONDITIONS, CONDITION_GROUPS, conditionText, MATCH_SOURCE, routeRuleSetText, type ConditionOptions } from '@/lib/conditions'
import { list, type Item } from '@/lib/config'
import { ACTION_FIELDS } from '@/lib/route-actions'

export type MatchRule = Record<string, unknown>

export function childrenOf(rule: MatchRule): MatchRule[] {
  return Array.isArray(rule.rules) ? rule.rules.filter(isObject) : []
}

// Rows hold native values. Keep everything the current menu cannot edit.
export function updateMatches(rule: MatchRule, before: ConditionOptions[], after: ConditionOptions[]) {
  const next = { ...rule }
  for (const row of before) for (const key of Object.keys(row)) delete next[key]
  for (const row of after) Object.assign(next, row)
  return next
}

// A shared tree editor uses each rule family's own field menu. Keep fields
// outside the menu intact, but don't mistake action parameters for matches.
export function createMatches(groups: string[][], actionKeys: Set<string>) {
  const matchKeys = groups.flat()

  // Keep the original types, including numeric DNS record types and flags.
  function matchRows(rule: MatchRule) {
    const rows: ConditionOptions[] = []
    for (const key of Object.keys(rule)) {
      if (!matchKeys.includes(key)) continue
      const raw = rule[key]
      if (raw == null || raw === false || raw === '' || (Array.isArray(raw) && !raw.length)) continue
      const row: ConditionOptions = { [key]: raw }
      if (key === 'rule_set' && rule[MATCH_SOURCE] != null) row[MATCH_SOURCE] = rule[MATCH_SOURCE]
      rows.push(row)
    }
    return rows
  }

  function unhandledFields(rule: MatchRule) {
    return Object.keys(rule).filter((key) => !matchKeys.includes(key) && !actionKeys.has(key)
      && !['type', 'rules', 'mode', 'invert', MATCH_SOURCE].includes(key))
  }

  function matchSummary(rule: MatchRule, route = false): string {
    let parts: string[]
    if (rule.type === 'logical') {
      const joiner = rule.mode === 'or' ? ' OR ' : ' AND '
      parts = [childrenOf(rule).map((child) => `(${matchSummary(child, route)})`).join(joiner)]
    } else {
      // Show the distinguishing test before the common response selector.
      const keys = [...matchKeys, ...unhandledFields(rule)].filter((k) => rule[k] != null && rule[k] !== false && k !== 'match_response')
      if (rule.match_response) keys.push('match_response')
      parts = keys.map((k) => {
        const item = rule[k]
        if (k === 'rule_set' && route) return `rule_set ${routeRuleSetText(rule)}`
        if (CONDITIONS[k]?.kind === 'map') return `${k} ${addressSummary(item)}`
        if (item === true) return k === 'match_response' ? 'match_response true' : k
        const text = isObject(item) ? JSON.stringify(item) : list(item).join(', ')
        return `${k} ${text}${k === 'rule_set' && rule[MATCH_SOURCE] ? '（来源）' : ''}`
      })
    }
    const summary = parts.join(' · ') || '全部匹配'
    return rule.invert ? `NOT (${summary})` : summary
  }

  return { groups, matchRows, unhandledFields, matchSummary }
}

export type Matches = ReturnType<typeof createMatches>
export const routeMatches = createMatches(CONDITION_GROUPS, new Set(['action', ...ACTION_FIELDS]))

export function subruleError(rule: MatchRule, matches: Matches): string | undefined {
  if (rule.type === 'logical') {
    if (rule.mode !== 'and' && rule.mode !== 'or') return '请选择 AND 或 OR'
    if (!Array.isArray(rule.rules) || !rule.rules.length) return '逻辑规则至少需要一条子规则'
    for (const [index, child] of rule.rules.entries()) {
      const error = isObject(child) ? subruleError(child, matches) : '子规则格式错误'
      if (error) return `第 ${index + 1} 条子规则：${error}`
    }
  } else if (!matches.matchRows(rule).length && !matches.unhandledFields(rule).length) {
    return '普通子规则至少需要一个匹配条件'
  }
}

export type RuleKind = 'standard' | 'logical'
export type RouteItem = Item<'route_rule'>

export function ruleText({ value }: RouteItem) {
  if (value.type !== 'logical') return conditionText(value, true)
  const mode = value.mode === 'or' ? 'or' : 'and'
  const parts = childrenOf(value).map(child => '(' + routeMatches.matchSummary(child, true) + ')')
  return { type: (value.invert ? 'not ' : '') + mode, value: parts.join(mode === 'or' ? ' OR ' : ' AND ') }
}
