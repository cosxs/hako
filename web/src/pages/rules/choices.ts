import { first, itemsOf } from '@/lib/config'
import type { GroupState } from '@/lib/groups'
import { activeOutbound, isGroup } from '@/lib/policy'
import type { Profile } from '@/lib/profile'

type ChoiceGroup = { title: string; items: [string, string][] }

// This is a placeholder only. Selecting the same tag explicitly must still write route.final.
export function implicitFinalLabel(profile: Profile, state?: GroupState) {
  const first = profile.outbounds.find(item => activeOutbound(item, state))?.value
  return first ? first.tag || first.type : '直连（未配置出站）'
}

export function outboundChoices(profile: Profile, state?: GroupState, allowEmpty = false): ChoiceGroup[] {
  const builtin: ChoiceGroup = { title: '', items: [] }
  const nodes: ChoiceGroup = { title: '节点', items: [] }
  const endpoints: ChoiceGroup = { title: '端点', items: [] }
  const groups: ChoiceGroup = { title: '策略组', items: [] }
  if (allowEmpty) builtin.items.push(['', '不指定'])
  for (const item of profile.destinations) {
    const { tag, type } = item.value
    if (!tag || type === 'shadowtls' || !activeOutbound(item, state)) continue
    if (item.kind === 'endpoint') endpoints.items.push([tag, tag])
    else if (isGroup(item)) groups.items.push([tag, tag])
    else if (item.extra.hidden) builtin.items.push([tag, tag])
    else nodes.items.push([tag, tag])
  }
  // Subscription references use the final tag, including the configured prefix.
  const known = new Set(endpoints.items.map(([tag]) => tag))
  for (const source of Object.values(state?.nodes ?? {})) {
    for (const { tag, hidden, endpoint } of source) {
      if (hidden || known.has(tag)) continue
      if (endpoint) endpoints.items.push([tag, tag])
      else nodes.items.push([tag, tag])
    }
  }
  return [builtin, nodes, endpoints, groups].filter(group => group.items.length)
}

export function initialRuleOutbound(profile: Profile) {
  return outboundChoices(profile)[0]?.items[0]?.[0] ?? ''
}

export function routeHttpClientChoices(profile: Profile) {
  const clients = itemsOf(profile, 'http_client').filter(client => client.extra.enabled)
  const tags = clients.flatMap(({ value }) => value.tag ? [value.tag] : [])
  return {
    items: Object.fromEntries(tags.map(tag => [tag, tag])),
    inherited: first(profile, 'route')?.value.default_http_client || clients[0]?.value.tag || '',
    disabled: !tags.length,
    placeholder: clients.length ? clients[0].value.tag || '未命名 HTTP 客户端' : '未定义 HTTP 客户端',
  }
}
