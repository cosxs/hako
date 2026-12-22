import { applyEdits, itemsOf, list } from '@/lib/config'
import { label, type Profile } from '@/lib/policy'
import { fixedRouteRule, fixedRouteRules, routeRules, type RouteItem } from '@/lib/rules'
import { call } from '@/lib/ubus'

type RouteDefaults = { rules: RouteItem[] }

export async function loadRouteDefaults(): Promise<RouteDefaults> {
  const { items } = await call<{ items: RouteItem[] }>('luci.hako', 'route_rule_defaults')
  if (!items?.length) throw new Error('无法读取 Hako 默认模板')
  for (const { marker } of fixedRouteRules) {
    if (items.filter(item => item.extra.builtin === marker).length !== 1)
      throw new Error('默认模板的内置路由规则标记缺失或重复')
  }
  return { rules: items }
}

// Imported rules with the same content remain editable without a template marker.
export function splitRouteRules(profile: Profile) {
  const all = routeRules(profile)
  const builtin = fixedRouteRules.flatMap(({ marker }) => all.filter(item => item.extra.builtin === marker))
  const custom = all.filter(item => !fixedRouteRule(item))
  return { builtin, custom }
}

export function routeDefaultsProblem(profile: Profile, defaults: RouteDefaults) {
  const active = (kind: 'outbound' | 'rule_set' | 'dns_server', tag: string) =>
    itemsOf(profile, kind).some(item => item.extra.enabled && label(item) === tag)
  for (const { value } of defaults.rules) {
    if (value.outbound && !active('outbound', value.outbound)) return `出站 ${value.outbound} 不存在或已停用`
    if (value.server && !active('dns_server', value.server)) return `DNS 服务器 ${value.server} 不存在或已停用`
    for (const tag of list(value.rule_set)) if (!active('rule_set', tag)) return `规则集 ${tag} 不存在或已停用`
  }
}

export function replaceRouteRules(profile: Profile, defaults: RouteDefaults) {
  const error = routeDefaultsProblem(profile, defaults)
  if (error) throw new Error(error)
  return applyEdits(profile, { action: 'restore', kind: 'route_rule' })
}
