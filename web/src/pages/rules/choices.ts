import { first, itemsOf } from '@/lib/config'
import type { GroupState } from '@/lib/groups'
import { isGroup, type OutboundItem, type Profile } from '@/lib/policy'

type ChoiceGroup = { title: string; items: [string, string][] }

// The generator skips disabled outbounds and groups still waiting for their first subscription.
function activeOutbound(item: OutboundItem, state?: GroupState) {
  return item.extra.enabled && (!item.extra.policy_path || !state || Object.hasOwn(state.members, item.id))
}

// This is a placeholder only. Selecting the same tag explicitly must still write route.final.
export function implicitFinalLabel(profile: Profile, state?: GroupState) {
  const first = profile.outbounds.find(item => activeOutbound(item, state))?.value
  return first ? first.tag || first.type : '直连（未配置出站）'
}

export function outboundChoices(profile: Profile, state?: GroupState, allowEmpty = false): ChoiceGroup[] {
  const builtin: ChoiceGroup = { title: '', items: [] }
  const nodes: ChoiceGroup = { title: '节点', items: [] }
  const groups: ChoiceGroup = { title: '策略组', items: [] }
  if (allowEmpty) builtin.items.push(['', '不指定'])
  for (const item of profile.outbounds) {
    const { tag, type } = item.value
    if (!tag || type === 'shadowtls' || !activeOutbound(item, state)) continue
    if (isGroup(item)) groups.items.push([tag, tag])
    else if (item.extra.hidden) builtin.items.push([tag, tag])
    else nodes.items.push([tag, tag])
  }
  // Subscription references use the final tag, including the configured prefix.
  for (const source of Object.values(state?.nodes ?? {}))
    for (const { tag, hidden } of source) if (!hidden) nodes.items.push([tag, tag])
  return [builtin, nodes, groups].filter(group => group.items.length)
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
