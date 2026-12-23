import type { EndpointReference } from '@/lib/policy'
import type { OutboundReference } from '@/sing-box/shared/dial'

export function referenceTag(value: OutboundReference) {
  return typeof value === 'string' ? value : value.tag
}

export function referenceLabel(value: OutboundReference) {
  if (typeof value === 'string') return value
  const option = value.peer || value.exit_node
  return option ? `${value.tag} · ${option}` : value.tag
}

// Stable option IDs distinguish two references to the same endpoint.
export function referenceKey(value: OutboundReference) {
  return typeof value === 'string' || (!value.peer && !value.exit_node)
    ? referenceTag(value) : JSON.stringify([value.tag, value.peer, value.exit_node])
}

export function peerTags(endpoint: EndpointReference) {
  if (endpoint.peerTags) return endpoint.peerTags
  const peers = endpoint.value.peers ?? []
  if (peers.some(peer => peer.allowed_ips != null)) return []
  return peers.flatMap(peer => peer.tag ? [peer.tag] : [])
}
