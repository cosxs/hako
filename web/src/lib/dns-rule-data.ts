import { DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { isObject } from '@/lib/client-fields'
import { addItem, applyEdits, deleteItem, itemsOf, list, newId, patchItem, type Edit, type Item } from '@/lib/config'
import { label, type Profile } from '@/lib/policy'
import { call } from '@/lib/ubus'
import type { NativeObject } from '@/sing-box/config'

export type DnsRule = NativeObject
export type DnsRow = {
  id: string
  builtin?: string
  rule: DnsRule
  enabled: boolean
  comment: string
}
export type BuiltinDnsRow = { row: DnsRow; index: number }

export function dnsServers(profile: Profile) {
  return itemsOf(profile, 'dns_server').filter(item => item.extra.enabled)
}

export function dnsConfigServerChoices(profile: Profile): Record<string, string> {
  return Object.fromEntries(dnsServers(profile).filter(s => s.value.type === 'local').map(s => [label(s), label(s)]))
}

function dnsRow({ id, value, extra }: Item<'dns_rule'>): DnsRow {
  return { id, rule: value, builtin: extra.builtin, enabled: extra.enabled, comment: extra.comment ?? '' }
}

export function readDnsRows(profile: Profile) {
  return itemsOf(profile, 'dns_rule').map(dnsRow)
}

export async function loadDnsDefaults() {
  const { items } = await call<{ items: Item<'dns_rule'>[] }>('luci.hako', 'dns_rule_defaults')
  if (!items?.length) throw new Error('默认模板中没有 DNS 规则')
  return items.map(dnsRow)
}

export function splitDnsRows(rows: DnsRow[]) {
  const builtin: BuiltinDnsRow[] = []
  const custom: DnsRow[] = []
  rows.forEach((row, index) => {
    if (row.builtin) builtin.push({ row, index })
    else custom.push(row)
  })
  return { builtin, custom }
}

export function reorderCustomDnsRows(rows: DnsRow[], custom: DnsRow[], ids: string[]) {
  const visible = new Map(custom.map(row => [row.id, row]))
  if (ids.length !== visible.size || new Set(ids).size !== visible.size || ids.some(id => !visible.has(id)))
    throw new Error('DNS 规则列表已变化，请重新排序')
  let i = 0
  return rows.map(row => visible.has(row.id) ? visible.get(ids[i++])! : row)
}

export function ruleTree(rule: DnsRule): DnsRule[] {
  return [rule, ...(Array.isArray(rule.rules) ? rule.rules.filter(isObject).flatMap(ruleTree) : [])]
}

export const names = list

export function nativeRuleUsers(profile: Profile, target: Item<'dns_server' | 'rule_set'>) {
  const tag = label(target)
  return itemsOf(profile, 'dns_rule').filter(({ value }) => ruleTree(value).some(rule => {
    if (target.kind === 'rule_set') return list(rule.rule_set).includes(tag)
    return rule.server === tag || list(rule.preferred_by).includes(tag)
      || DNS_SERVER_MAPS.some(key => isObject(rule[key]) && Object.hasOwn(rule[key], tag))
  })).length
}

// Keep the execution order of the full array, including built-ins hidden in
// the main table. An inserted rule may need to precede the FakeIP catch-all.
export function writeDnsRows(profile: Profile, next: DnsRow[]) {
  const old = itemsOf(profile, 'dns_rule')
  const previous = new Map(old.map(row => [row.id, row]))
  const keep = new Set(next.map(row => row.id))
  const edits: Edit[] = old.filter(row => !keep.has(row.id)).map(deleteItem)
  const current = old.filter(row => keep.has(row.id)).map(row => row.id)
  const ids = next.map(({ id, rule, comment, enabled }) => {
    const original = previous.get(id)
    if (!original) {
      const fresh = newId('dns_rule')
      edits.push(addItem('dns_rule', rule, { enabled, comment: comment.trim() }, fresh))
      current.push(fresh)
      return fresh
    }
    const extra = {
      ...(enabled !== original.extra.enabled && { enabled }),
      ...(comment !== (original.extra.comment ?? '') && { comment: comment.trim() }),
    }
    if (rule !== original.value || Object.keys(extra).length) edits.push(patchItem(original, rule, extra))
    return id
  })
  if (ids.some((id, i) => id !== current[i])) edits.push({ action: 'order', kind: 'dns_rule', ids })
  return applyEdits(profile, edits)
}
