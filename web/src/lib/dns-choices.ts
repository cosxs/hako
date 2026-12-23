import { itemsOf, type Item } from '@/lib/config'
import { activeOutbound, label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'

export const STRATEGIES: Record<string, string> = {
  prefer_ipv4: '优先 IPv4',
  prefer_ipv6: '优先 IPv6',
  ipv4_only: '仅 IPv4',
  ipv6_only: '仅 IPv6',
}

export const REMOTE_DNS_TYPES = {
  udp: 'UDP', tcp: 'TCP', tls: 'TLS', quic: 'QUIC', https: 'HTTPS', h3: 'HTTP/3',
}

export const DNS_TYPES: Record<string, string> = { local: 'local', ...REMOTE_DNS_TYPES, tailscale: 'Tailscale' }

export function dnsServers(profile: Profile) {
  return itemsOf(profile, 'dns_server').filter(item => item.extra.enabled)
}

export function providesDnsConfig(type: string) {
  return type === 'local' || type === 'tailscale'
}

export function dnsConfigServerChoices(profile: Profile): Record<string, string> {
  return Object.fromEntries(dnsServers(profile).filter(s => providesDnsConfig(s.value.type)).map(s => [label(s), label(s)]))
}

// Dial and route selectors offer supported transports only. Imported servers
// remain available to DNS rules through dnsServers.
export function activeDnsServers(profile: Profile) {
  return dnsServers(profile).filter(s => s.value.type === 'fakeip' || Object.hasOwn(DNS_TYPES, s.value.type))
}

export function domainResolverChoices(profile: Profile, exclude?: Item | null) {
  const resolvers = activeDnsServers(profile).filter(s => s.id !== exclude?.id && s.value.type !== 'fakeip')
  return Object.fromEntries(resolvers.map(s => [label(s), label(s)]))
}

export function dialChoices(profile: Profile, exclude?: Item | null) {
  const outbounds = profile.destinations.filter(s => s.id !== exclude?.id && s.value.type !== 'direct' && s.id !== 'global' && activeOutbound(s))
  return {
    endpoints: profile.endpointRefs,
    outbounds: Object.fromEntries(outbounds.map(s => [label(s), label(s)])),
    resolvers: domainResolverChoices(profile, exclude),
  }
}
