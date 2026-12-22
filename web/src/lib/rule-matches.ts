import { addressSummary } from '@/lib/address-conditions'
import { isObject, parseOptions } from '@/lib/client-fields'
import { CONDITION_GROUPS, CONDITIONS, MATCH_KEYS, MATCH_SOURCE, conditionKeys, conditionOptions, findRuleSet, standardConditions, type ConditionOptions } from '@/lib/conditions'
import { flag } from '@/lib/config'
import { parseRcode } from '@/lib/dns-rcode'
import { names } from '@/lib/dns-rule-data'
import { label, type Profile } from '@/lib/policy'
import { ACTION_FIELDS } from '@/lib/route-actions'

export type MatchRule = Record<string, unknown>

export function childrenOf(rule: MatchRule): MatchRule[] {
  return Array.isArray(rule.rules) ? rule.rules.filter(isObject) : []
}

export function updateMatches(profile: Profile, rule: MatchRule, before: ConditionOptions[], after: ConditionOptions[]) {
  const next = { ...rule }
  for (const row of before) {
    if (after.includes(row)) continue
    const [key] = conditionKeys(row)
    if (!after.some((other) => Object.hasOwn(other, key))) delete next[key]
    if (key === 'rule_set') delete next[MATCH_SOURCE]
  }
  for (const row of after) {
    if (before.includes(row)) continue
    const [key] = conditionKeys(row)
    const values = names(row[key])
    const kind = CONDITIONS[key].kind
    if (key === 'rule_set') {
      next[key] = values.map((ref) => {
        const set = findRuleSet(profile, ref)
        return set ? label(set) : ref
      })
      if (row[MATCH_SOURCE] === '1') next[MATCH_SOURCE] = true
    } else if (key === 'ip_version') next[key] = Number(values[0])
    else if (['port', 'source_port', 'user_id'].includes(key)) next[key] = values.map(Number)
    else if (key === 'query_type') next[key] = values.map((v) => /^\d+$/.test(v) ? Number(v) : v)
    else if (kind === 'rcode') next[key] = parseRcode(values[0])
    else if (kind === 'map' || key === 'match_response') next[key] = JSON.parse(values[0])
    else if (kind === 'flag') next[key] = true
    else if (kind === 'choice' || kind === 'text') next[key] = values[0]
    else next[key] = values
  }
  return next
}

// A shared tree editor uses each rule family's own field menu. Keep fields
// outside the menu intact, but don't mistake action parameters for matches.
export function createMatches(groups: string[][], actionKeys: Set<string>) {
  const matchKeys = groups.flat()

  // Keep the original native JSON for fields that have not been edited. In
  // particular preserve unknown fields, single values and numeric record types.
  function matchRows(rule: MatchRule) {
    const rows: ConditionOptions[] = []
    for (const key of Object.keys(rule)) {
      if (!matchKeys.includes(key)) continue
      const raw = rule[key]
      if (raw == null || raw === false || raw === '' || (Array.isArray(raw) && !raw.length)) continue
      const kind = CONDITIONS[key].kind
      // true (latest untagged response) is distinct from an evaluation tagged "true".
      const row: ConditionOptions = { [key]: kind === 'map' || key === 'match_response' ? JSON.stringify(raw) : kind === 'flag' ? '1' : names(raw) }
      if (key === 'rule_set' && rule[MATCH_SOURCE]) row[MATCH_SOURCE] = '1'
      rows.push(row)
    }
    return rows
  }

  function unhandledFields(rule: MatchRule) {
    return Object.keys(rule).filter((key) => !matchKeys.includes(key) && !actionKeys.has(key)
      && !['type', 'rules', 'mode', 'invert', MATCH_SOURCE].includes(key))
  }

  function matchSummary(rule: MatchRule): string {
    let parts: string[]
    if (rule.type === 'logical') {
      const joiner = rule.mode === 'or' ? ' OR ' : ' AND '
      parts = [childrenOf(rule).map((child) => `(${matchSummary(child)})`).join(joiner)]
    } else {
      // Show the distinguishing test before the common response selector.
      const keys = [...matchKeys, ...unhandledFields(rule)].filter((k) => rule[k] != null && rule[k] !== false && k !== 'match_response')
      if (rule.match_response) keys.push('match_response')
      parts = keys.map((k) => {
        const item = rule[k]
        if (CONDITIONS[k]?.kind === 'map') return `${k} ${addressSummary(item)}`
        if (item === true) return k === 'match_response' ? 'match_response true' : k
        const text = isObject(item) ? JSON.stringify(item) : names(item).join(', ')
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

// The form represents immediate children as fields or native JSON. In older profiles
// the section can carry an invert flag in addition to the JSON payload.
export function readRouteChild(profile: Profile, row: ConditionOptions): MatchRule | null {
  try {
    const child = row.json ? parseOptions(String(row.json)) : updateMatches(profile, {}, [], standardConditions(row))
    if (!child) return null
    return flag(row.invert) ? { ...child, invert: true } : child
  } catch {
    return null
  }
}

export function writeRouteChild(profile: Profile, child: MatchRule, previous: ConditionOptions = {}): ConditionOptions {
  const row = { ...previous }
  delete row.invert
  if (previous.json || child.type === 'logical') {
    row.json = JSON.stringify(child)
    return row
  }
  // Keep field-based child references as form section IDs. Only nested
  // groups and previously imported JSON use sing-box tags on disk.
  for (const key of [...MATCH_KEYS, MATCH_SOURCE]) delete row[key]
  for (const match of routeMatches.matchRows(child)) {
    const [key] = conditionKeys(match)
    const values = names(match[key])
    Object.assign(row, conditionOptions(profile, key, values))
    if (match[MATCH_SOURCE]) row[MATCH_SOURCE] = '1'
  }
  if (child.invert) row.invert = '1'
  return row
}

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
