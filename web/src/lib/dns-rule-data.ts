import { hashKey } from '@tanstack/react-query'

import { DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { isObject } from '@/lib/client-fields'
import { parseRcode } from '@/lib/dns-rcode'
import { deleteSections } from '@/lib/outbounds'
import { label, type Profile } from '@/lib/policy'
import { call } from '@/lib/ubus'
import { applying, deleteOptions, getConfig, order, writeSection, type UciSection } from '@/lib/uci'

export type DnsRule = Record<string, unknown>
export type DnsRow = {
  id: string
  builtin?: string
  section?: UciSection
  rule: DnsRule
  enabled: boolean
  comment: string
}
export type BuiltinDnsRow = { row: DnsRow; index: number }

type RuleSource = Pick<Profile, 'sections'>

export function resolveSection(profile: RuleSource, type: string, ref: string) {
  const items = profile.sections.filter((item) => item['.type'] === type)
  return items.find((item) => item['.name'] === ref) ?? items.find((item) => item.tag === ref)
}

export function dnsServers(profile: Profile) {
  return profile.sections.filter((item) => item['.type'] === 'dns_server' && item.enabled !== '0')
}

// Of the DNS types Hako currently generates, only local provides both
// preferred-domain matching and DNS environment information.
export function dnsConfigServerChoices(profile: Profile): Record<string, string> {
  return Object.fromEntries(dnsServers(profile).filter((s) => s.type === 'local').map((s) => [label(s), label(s)]))
}

// Old UCI rules use section references. Native JSON, including imported rules,
// uses sing-box tags. Normalize only the original field-based sections.
function legacyRule(profile: RuleSource, section: UciSection): DnsRule {
  const rule: DnsRule = {}
  for (const [key, value] of Object.entries(section)) {
    if (key.startsWith('.') || ['hidden', 'enabled', 'comment', 'builtin'].includes(key) || value === '') continue
    if (key === 'server' || key === 'rule_set') {
      const refs = names(value).map((ref) => {
        const target = resolveSection(profile, key === 'server' ? 'dns_server' : 'rule_set', ref)
        return target ? label(target) : ref
      })
      rule[key] = key === 'server' ? refs[0] : refs
    } else if (key === 'interface_address' || DNS_SERVER_MAPS.includes(key)) {
      try {
        rule[key] = JSON.parse(String(value))
      } catch {
        throw new Error(`DNS 规则中的 ${key} 格式错误，请检查配置。`)
      }
    } else if (key === 'rcode' || key === 'response_rcode') {
      rule[key] = parseRcode(value) ?? value
    } else if (key === 'match_response') {
      rule[key] = value === '1' || value === 'true' ? true : value
    } else if (['ip_is_private', 'ip_accept_any', 'rule_set_ip_cidr_match_source', 'disable_cache', 'invert'].includes(key)) {
      rule[key] = ['1', 'true', 'on', 'yes'].includes(String(value))
    } else if (key === 'rewrite_ttl') {
      rule[key] = Number(value)
    } else {
      rule[key] = value
    }
  }
  return rule
}

function parseRules(raw: unknown, single = false): DnsRule[] {
  if (!raw) return []
  try {
    const result = JSON.parse(String(raw))
    const rules = !single && Array.isArray(result) ? result : [result]
    if (rules.every(isObject)) return rules
  } catch {
    // Never treat a failed import as an empty rule list.
  }
  throw new Error('DNS 规则格式错误，请检查配置中的 json 和 custom_rules。原配置已保留。')
}

export function readDnsRows(profile: RuleSource): DnsRow[] {
  const rows = profile.sections.filter((section) => section['.type'] === 'dns_rule').map((section): DnsRow => {
    const rule = section.json ? parseRules(section.json, true)[0] : legacyRule(profile, section)
    if (!rule) throw new Error('无法读取 DNS 规则，请检查配置。')
    const builtin = typeof section.builtin === 'string' ? section.builtin : undefined
    return { id: section['.name'], section, builtin, enabled: section.enabled !== '0', comment: String(section.comment ?? ''), rule }
  })
  const custom = profile.sections.find((s) => s['.type'] === 'dns')?.custom_rules
  const imported = parseRules(custom).map((rule, i) => ({ id: `custom:${i}`, rule, comment: '', enabled: true }))
  const at = rows.findIndex((row) => row.enabled && row.rule.action === 'evaluate')
  rows.splice(at < 0 ? rows.length : at, 0, ...imported)
  return rows
}

export async function loadDnsDefaults() {
  const { sections } = await call<{ sections?: UciSection[] }>('luci.hako', 'dns_rule_defaults')
  if (!Array.isArray(sections)) throw new Error('无法读取 Hako 默认模板')
  const rows = readDnsRows({ sections })
  if (!rows.length) throw new Error('默认模板中没有 DNS 规则')
  return rows
}

// Profiles created before the builtin marker used anonymous template sections.
// Match each default at most once and keep edited rules and user copies visible.
export function splitDnsRows(rows: DnsRow[], defaults: DnsRow[]) {
  const matched = new Map<DnsRow, string>()
  for (const preset of defaults) {
    if (!preset.builtin) continue
    let active = rows.find((row) => row.builtin === preset.builtin && !matched.has(row))
    if (!active) {
      const expected = hashKey([preset.rule])
      active = rows.find((row) => {
        if (matched.has(row) || row.builtin || !row.section?.['.anonymous'] || row.comment !== preset.comment || row.enabled !== preset.enabled) return false
        if (hashKey([row.rule]) === expected) return true
        // The original factory template used a one-second FakeIP TTL.
        return preset.builtin === 'fakeip' && !row.section.json
          && row.rule.rewrite_ttl === 1 && hashKey([row.rule]) === hashKey([{ ...preset.rule, rewrite_ttl: 1 }])
      })
    }
    if (active) matched.set(active, preset.builtin)
  }
  // Edit the configured rule in its original slot. A legacy rule gains its
  // stable marker on the first save so changing its fields won't reclassify it.
  const builtin: BuiltinDnsRow[] = []
  const custom: DnsRow[] = []
  rows.forEach((row, index) => {
    const marker = matched.get(row)
    if (marker) builtin.push({ index, row: row.builtin ? row : { ...row, builtin: marker } })
    else custom.push(row)
  })
  return { builtin, custom }
}

// Reordering the custom table must not move or drop the hidden template rows.
export function reorderCustomDnsRows(rows: DnsRow[], custom: DnsRow[], ids: string[]) {
  const visible = new Map(custom.map((row) => [row.id, row]))
  if (ids.length !== visible.size || new Set(ids).size !== visible.size || ids.some((id) => !visible.has(id))) {
    throw new Error('DNS 规则列表已变化，请重新排序')
  }
  let index = 0
  return rows.map((row) => visible.has(row.id) ? visible.get(ids[index++])! : row)
}

export function ruleTree(rule: DnsRule): DnsRule[] {
  return [rule, ...(Array.isArray(rule.rules) ? rule.rules.filter(isObject).flatMap(ruleTree) : [])]
}

export function names(value: unknown): string[] {
  return value == null ? [] : (Array.isArray(value) ? value : [value]).map(String)
}

// The field-based sections already participate in UCI reference checks.
export function nativeRuleUsers(profile: Profile, target: UciSection) {
  const tag = label(target)
  return profile.sections.reduce((count, section) => {
    const raw = section['.type'] === 'dns' ? section.custom_rules : section['.type'] === 'dns_rule' ? section.json : ''
    try {
      if (!raw) {
        if (section['.type'] !== 'dns_rule' || target['.type'] !== 'dns_server') return count
        const referenced = DNS_SERVER_MAPS.some((key) => section[key] && Object.hasOwn(JSON.parse(String(section[key])), tag))
        return count + Number(referenced || names(section.preferred_by).includes(tag))
      }
      return count + parseRules(raw, section['.type'] === 'dns_rule').filter((root) => ruleTree(root).some((rule) => {
        if (target['.type'] === 'rule_set') return names(rule.rule_set).includes(tag)
        return rule.server === tag || names(rule.preferred_by).includes(tag)
          || DNS_SERVER_MAPS.some((key) => isObject(rule[key]) && Object.hasOwn(rule[key], tag))
      })).length
    } catch {
      return count + 1
    }
  }, 0)
}

// Reuse the current DNS section slots, never a template's anonymous UCI IDs.
// Restoring also works when an old custom_rules array cannot be parsed.
export function replaceDnsRows(profile: Profile, defaults: DnsRow[]) {
  if (!defaults.length) throw new Error('默认模板中没有 DNS 规则')
  const before = profile.sections.filter((section) => section['.type'] === 'dns_rule')
    .map((section) => ({ id: section['.name'], section }))
  const next = defaults.map(({ rule, comment, enabled, builtin }, index) => ({
    id: before[index]?.id ?? `default:${index}`, rule, comment, enabled, builtin,
  }))
  return writeDnsRows(profile, before, next)
}

// Persist only changed rows. Import legacy custom_rules once, in the same UCI
// transaction as the first edit, and keep unrelated sections in their slots.
type PreviousRow = { id: string; section?: UciSection; rule?: DnsRule }
export async function writeDnsRows(profile: Profile, before: PreviousRow[], next: DnsRow[]) {
  const { config, sections } = profile
  const dns = sections.find((s) => s['.type'] === 'dns')
  const previous = new Map(before.map((row) => [row.id, row]))
  const keep = new Set(next.map((row) => row.id))
  const deleted = before.flatMap((row) => row.section && !keep.has(row.id) ? [row.section] : [])
  const inbounds = deleted.length ? (await getConfig('hako')).filter((s) => s['.type'] === 'inbound') : []
  await applying(config, async () => {
    const ids: string[] = []
    const added: string[] = []
    const taken = new Set(sections.map((s) => s['.name']))
    const prefix = `dns_rule_${Date.now()}_`
    let seq = 0
    for (const row of next) {
      const old = previous.get(row.id)
      const section = old?.section
      if (section && row === old) {
        ids.push(row.id)
        continue
      }
      const values: Record<string, string> = { enabled: row.enabled ? '' : '0', comment: row.comment.trim(), builtin: row.builtin ?? '' }
      if (!section || row.rule !== old?.rule) {
        // A section has exactly one representation, even after a change of action.
        if (section) for (const key of Object.keys(section)) {
          if (!key.startsWith('.') && !['enabled', 'comment', 'builtin', 'hidden'].includes(key)) values[key] = ''
        }
        values.json = JSON.stringify(row.rule)
      }
      let newName: string | undefined
      if (!section) {
        do { newName = prefix + seq++ } while (taken.has(newName))
        taken.add(newName)
      }
      const name = await writeSection(config, section ?? null, 'dns_rule', values, newName)
      ids.push(name)
      if (!section) added.push(name)
    }
    if (dns?.custom_rules != null) await deleteOptions(config, dns['.name'], ['custom_rules'])
    if (deleted.length) await deleteSections(profile, deleted, inbounds)
    const remaining = sections.filter((s) => !deleted.includes(s))
    const current = remaining.filter((s) => s['.type'] === 'dns_rule').map((s) => s['.name']).concat(added)
    if (current.some((name, i) => name !== ids[i])) {
      let i = 0
      const all = remaining.map((s) => s['.type'] === 'dns_rule' ? ids[i++] : s['.name'])
      await order(config, all.concat(ids.slice(i)))
    }
  })
}
