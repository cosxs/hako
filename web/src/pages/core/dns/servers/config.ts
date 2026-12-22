import { DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { headerOptions, headerRows, isObject, type ClientOptions } from '@/lib/client-fields'
import { addItem, applyEdits, editItem, first, itemsOf, list, text, type Item } from '@/lib/config'
import { dialValues, resolverTag } from '@/lib/dial'
import { activeDnsServers } from '@/lib/dns-choices'
import { label, type Profile } from '@/lib/policy'
import { nativeRuleUsers, ruleTree } from '@/lib/rule-references'
import { QUIC_TLS_GROUPS, tlsOptions } from '@/lib/tls'
import type { ConfigValues } from '@/sing-box/config'

const PLAIN_DNS_TYPES = ['udp', 'tcp']
export const HTTPS_DNS_TYPES = ['https', 'h3']
export const TLS_DNS_TYPES = ['tls', 'quic', ...HTTPS_DNS_TYPES]
export const REMOTE_DNS_TYPES = [...PLAIN_DNS_TYPES, ...TLS_DNS_TYPES]
const DNS_QUERY_PATH = '/dns-query'

export function dnsTlsGroups(type: string) {
  return type === 'quic' || type === 'h3' ? QUIC_TLS_GROUPS : undefined
}

export function defaultDnsPort(type: string) {
  if (HTTPS_DNS_TYPES.includes(type)) return '443'
  if (TLS_DNS_TYPES.includes(type)) return '853'
  return PLAIN_DNS_TYPES.includes(type) ? '53' : ''
}

export type DnsServerValues = {
  tag: string
  type: string
  prefer_go: boolean
  neighbor_domain: string[]
  tls: ClientOptions
  dial: ClientOptions
  server: string
  server_port: string
  path: string
  headers: string[]
}

export function dnsServerValues(section: Item<'dns_server'> | null): DnsServerValues {
  const v = section?.value
  const type = v?.type || 'udp'
  const tls = { ...v?.tls }
  delete tls.enabled
  return {
    tag: section ? label(section) : '',
    type,
    prefer_go: !!v?.prefer_go,
    neighbor_domain: list(v?.neighbor_domain),
    tls,
    dial: dialValues(v),
    server: v?.server || '',
    server_port: text(v?.server_port) || defaultDnsPort(type),
    path: v?.path || DNS_QUERY_PATH,
    headers: headerRows(v?.headers),
  }
}

function serverOptions(v: DnsServerValues): ConfigValues['dns_server'] {
  const common = { ...v.dial, type: v.type, tag: v.tag.trim() }
  if (v.type === 'local') {
    const domains = v.neighbor_domain.map(s => s.trim()).filter(Boolean)
    return { ...common, prefer_go: v.prefer_go || undefined, neighbor_domain: domains.length ? domains : undefined }
  }
  if (!REMOTE_DNS_TYPES.includes(v.type)) return common
  const https = HTTPS_DNS_TYPES.includes(v.type)
  return {
    ...common,
    server: v.server.trim(),
    server_port: Number(v.server_port.trim() || defaultDnsPort(v.type)),
    path: https ? v.path.trim() || DNS_QUERY_PATH : undefined,
    headers: https ? headerOptions(v.headers) : undefined,
    tls: TLS_DNS_TYPES.includes(v.type) ? tlsOptions(v.tls) : undefined,
  }
}

function usesDnsMap(profile: Profile, tag: string) {
  return itemsOf(profile, 'route_rule').some(item => ruleTree(item.value).some(rule =>
    DNS_SERVER_MAPS.some(key => isObject(rule[key]) && Object.hasOwn(rule[key], tag))))
}

export function saveDnsServer(profile: Profile, section: Item<'dns_server'> | null, values: DnsServerValues) {
  if (section?.value.type === 'local' && values.type !== 'local' && usesDnsMap(profile, label(section))) {
    throw new Error('请先修改路由规则中引用该服务器的 dns_server_address 或 dns_search_domain')
  }
  const next = serverOptions(values)
  return applyEdits(profile, section ? editItem(section, serverOptions(dnsServerValues(section)), next) : addItem('dns_server', next))
}

export function dnsServerUsers(profile: Profile, server: Item<'dns_server'>) {
  const tag = label(server)
  const users: string[] = []
  const [a, b] = activeDnsServers(profile)
  const dns = first(profile, 'dns')?.value
  if (!dns?.final && a === server && b?.value.type === 'fakeip') {
    users.push('删除后 fakeip 会成为默认 DNS 服务器，请先为 final 选择其他服务器')
  }
  if (dns?.final === tag) users.push('DNS：默认 DNS 服务器')
  const resolver = first(profile, 'route')?.value.default_domain_resolver
  if ((isObject(resolver) ? resolver.server : resolver) === tag) users.push('路由：默认域名解析服务器')
  if (itemsOf(profile, 'route_rule').some(s => s.value.action === 'resolve' && s.value.server === tag)) users.push('路由规则：resolve')
  for (const item of profile.items) {
    if (item === server || resolverTag(item.value) !== tag) continue
    if (item.kind === 'ntp') users.push('NTP：域名解析')
    else if (item.kind === 'dns_server' || item.kind === 'http_client' || item.kind === 'outbound') {
      const owner = { dns_server: 'DNS 服务器', http_client: 'HTTP 客户端', outbound: '出站' }
      users.push(`${owner[item.kind]} ${label(item)}：域名解析`)
    }
  }
  const count = nativeRuleUsers(profile, server)
  if (count) users.push(`DNS 规则 ${count} 条`)
  if (usesDnsMap(profile, tag)) users.push('路由规则：DNS 服务器地址或搜索域')
  return users
}
