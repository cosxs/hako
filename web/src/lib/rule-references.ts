import { DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { isObject } from '@/lib/client-fields'
import { itemsOf, list, type Item } from '@/lib/config'
import { label, type Profile } from '@/lib/policy'
import type { NativeObject } from '@/sing-box/config'

export function ruleTree(rule: NativeObject): NativeObject[] {
  return [rule, ...(Array.isArray(rule.rules) ? rule.rules.filter(isObject).flatMap(ruleTree) : [])]
}

export function nativeRuleUsers(profile: Profile, target: Item<'dns_server' | 'rule_set'>) {
  const tag = label(target)
  return itemsOf(profile, 'dns_rule').filter(({ value }) => ruleTree(value).some(rule => {
    if (target.kind === 'rule_set') return list(rule.rule_set).includes(tag)
    return rule.server === tag || list(rule.preferred_by).includes(tag)
      || DNS_SERVER_MAPS.some(key => isObject(rule[key]) && Object.hasOwn(rule[key], tag))
  })).length
}
