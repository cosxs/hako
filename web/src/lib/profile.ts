import { referenceTag } from '@/lib/outbound-reference'
import { first, itemsOf, text, type Source } from '@/lib/config'
import type { Destination, EndpointItem, EndpointReference, OutboundItem } from '@/lib/policy'

export type Profile = Source & {
  outbounds: OutboundItem[]
  endpoints: EndpointItem[]
  endpointRefs: EndpointReference[]
  destinations: Destination[]
  globalGroup: string | null
}

export function profileFrom(source: Source): Profile {
  const outbounds = itemsOf(source, 'outbound')
  const endpoints = itemsOf(source, 'endpoint')
  // Only local items are editable. Subscriptions supply tag-only choices
  // for other forms, with no credentials or writable native item IDs.
  const endpointRefs: EndpointReference[] = [...endpoints]
  for (const { tag, type, source: subscriptionId, peers } of source.subscription_endpoints ?? []) {
    endpointRefs.push({ kind: 'endpoint', id: '@subscription/' + tag, subscriptionId, peerTags: peers,
      value: { type, tag }, extra: { enabled: true } })
  }
  const global = itemsOf(source, 'route_rule').find(item => text(item.value.clash_mode).toLowerCase() === 'global')
  const mode = source.mode || first(source, 'clash_api')?.value.default_mode || ''
  return {
    ...source, mode, outbounds, endpoints, endpointRefs,
    destinations: [...outbounds, ...endpointRefs],
    globalGroup: global?.value.outbound ? outbounds.find(item => item.value.tag === referenceTag(global.value.outbound ?? ''))?.id ?? null : null,
  }
}
