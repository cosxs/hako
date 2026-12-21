import { hashKey } from '@tanstack/react-query'

import { resolveSection } from '@/lib/dns-rule-data'
import { deleteSections, list, shiftedNames } from '@/lib/outbounds'
import { label, type Profile } from '@/lib/policy'
import { routeRules } from '@/lib/rules'
import { call } from '@/lib/ubus'
import { addSection, applying, getConfig, type UciSection } from '@/lib/uci'

type RouteDefaults = { sections: UciSection[]; rules: UciSection[] }
type Options = Record<string, string | string[]>

export async function loadRouteDefaults(): Promise<RouteDefaults> {
  const { sections } = await call<{ sections?: UciSection[] }>('luci.hako', 'route_rule_defaults')
  if (!Array.isArray(sections)) throw new Error('无法读取 Hako 默认模板')
  const rules = sections.filter((item) => item['.type'] === 'route_rule')
  if (!rules.length || rules.some((rule) => !rule.builtin) || new Set(rules.map((rule) => rule.builtin)).size !== rules.length) {
    throw new Error('默认模板的内置路由规则标记缺失或重复')
  }
  return { sections, rules }
}

function options(section: UciSection): Options {
  const values: Options = {}
  for (const key of Object.keys(section)) if (!key.startsWith('.')) values[key] = section[key]
  return values
}

// Before template markers were added, factory rules were anonymous sections.
// Only an exact, unmodified match can take an unclaimed factory slot.
function legacyKey(section: UciSection) {
  const fields = options(section)
  delete fields.builtin
  delete fields.hidden
  if (fields.enabled === '1') delete fields.enabled
  return hashKey([fields])
}

// Run the initial sniff, DNS, private-address and mode rules first. A new
// custom rule can then override the default rejects and regional routing.
const trailing = new Set(['reject_dot', 'reject_quic', 'cn_site', 'cn_ip'])

export function splitRouteRules(profile: Profile, defaults: RouteDefaults) {
  const all = routeRules(profile)
  const matched = new Map<UciSection, string>()
  for (const preset of defaults.rules) {
    const marker = String(preset.builtin)
    const key = legacyKey(preset)
    const section = all.find((s) => s.builtin === marker)
      ?? all.find((s) => !s.builtin && s['.anonymous'] && !matched.has(s) && legacyKey(s) === key)
    if (section) matched.set(section, marker)
  }
  const builtin: UciSection[] = []
  const custom: UciSection[] = []
  for (const section of all) {
    const marker = matched.get(section)
    if (marker) builtin.push(section.builtin ? section : Object.assign({}, section, { builtin: marker }))
    else custom.push(section)
  }
  const insertBefore = builtin.find((s) => trailing.has(String(s.builtin)))?.['.name']
  return { builtin, custom, insertBefore }
}

// Resolve references in the target profile, never copy the template's
// anonymous IDs. Missing dependencies must not restore a broader rule.
function defaultSections(profile: Profile, defaults: RouteDefaults, renamed = new Map<string, string>()) {
  const resolve = (type: string, ref: string) => {
    const template = resolveSection(defaults, type, ref)
    const tag = template ? label(template) : ref
    const target = resolveSection(profile, type, ref) ?? resolveSection(profile, type, tag)
    if (!target || target.enabled === '0') {
      const kind = type === 'outbound' ? '出站' : type === 'rule_set' ? '规则集' : 'DNS 服务器'
      throw new Error(`${kind} ${tag} 不存在或已停用`)
    }
    return renamed.get(target['.name']) ?? target['.name']
  }
  return defaults.sections.filter((s) => s['.type'] === 'route_rule' || s['.type'] === 'route_subrule').map((section) => {
    const values = options(section)
    if (values.outbound) values.outbound = resolve('outbound', String(values.outbound))
    if (values.server) values.server = resolve('dns_server', String(values.server))
    if (values.rule_set) values.rule_set = list(values.rule_set).map((ref) => resolve('rule_set', ref))
    return { type: section['.type'], values }
  })
}

export function routeDefaultsProblem(profile: Profile, defaults: RouteDefaults) {
  try {
    defaultSections(profile, defaults)
  } catch (error) {
    return (error as Error).message
  }
}

export async function replaceRouteRules(profile: Profile, defaults: RouteDefaults) {
  const previous = profile.sections.filter((s) => s['.type'] === 'route_rule' || s['.type'] === 'route_subrule')
  const next = defaultSections(profile, defaults, shiftedNames(profile.sections, previous))
  if (!next.length) throw new Error('默认模板中没有路由规则')
  const inbounds = (await getConfig('hako')).filter((section) => section['.type'] === 'inbound')
  await applying(profile.config, async () => {
    if (previous.length) await deleteSections(profile, previous, inbounds)
    for (const { type, values } of next) await addSection(profile.config, type, values)
  })
}
