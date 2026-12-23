import { DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { isObject } from '@/lib/client-fields'
import { itemsOf, list, type Item } from '@/lib/config'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import type { NativeObject } from '@/sing-box/config'

export function ruleTree(rule: NativeObject): NativeObject[] {
  return [rule, ...(Array.isArray(rule.rules) ? rule.rules.filter(isObject).flatMap(ruleTree) : [])]
}

export function nativeRuleUsers(profile: Profile, target: Item<'rule_set'>) {
  const tag = label(target)
  return itemsOf(profile, 'dns_rule').filter(({ value }) =>
    ruleTree(value).some(rule => list(rule.rule_set).includes(tag))).length
}

// An ordinary query target survives a server type change. Conditions reading
// the resolver's configuration also depend on its capabilities.
export function dnsRuleReferences(profile: Profile, tag: string) {
  let count = 0
  let resolve = false
  const conditions: { kind: 'dns_rule' | 'route_rule'; key: string }[] = []
  for (const { kind, value } of profile.items) {
    if (kind !== 'dns_rule' && kind !== 'route_rule') continue
    let used = false
    for (const rule of ruleTree(value)) {
      if (rule.server === tag) {
        if (kind === 'dns_rule') used = true
        else if (rule.action === 'resolve') resolve = true
      }
      if (kind === 'dns_rule' && list(rule.preferred_by).includes(tag)) {
        conditions.push({ kind, key: 'preferred_by' })
        used = true
      }
      for (const key of DNS_SERVER_MAPS) {
        if (!isObject(rule[key]) || !Object.hasOwn(rule[key], tag)) continue
        conditions.push({ kind, key })
        used = true
      }
    }
    if (kind === 'dns_rule' && used) count++
  }
  return { count, resolve, conditions }
}
