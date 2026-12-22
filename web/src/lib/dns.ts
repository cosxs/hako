import { DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { dialValues, headerOptions, headerRows, isObject, resolverTag, tlsOptions, type ClientOptions } from '@/lib/client-fields'
import { addItem, applyEdits, editItem, first, itemsOf, list, text, type Edit, type Item } from '@/lib/config'
import { singletonEdit } from '@/lib/core'
import { nativeRuleUsers, ruleTree } from '@/lib/dns-rule-data'
import { label, type Profile } from '@/lib/policy'
import type { ConfigValues } from '@/sing-box/config'

export const STRATEGIES: Record<string, string> = {
  prefer_ipv4: '优先 IPv4',
  prefer_ipv6: '优先 IPv6',
  ipv4_only: '仅 IPv4',
  ipv6_only: '仅 IPv6',
}

export const DNS_TYPES: Record<string, string> = {
  local: 'local', udp: 'UDP', tcp: 'TCP', tls: 'TLS', quic: 'QUIC', https: 'HTTPS', h3: 'HTTP/3',
}

const FAKEIP_RANGES = { inet4_range: '198.18.0.0/15', inet6_range: '2001:2::/48' }
const PLAIN_DNS_TYPES = ['udp', 'tcp']
export const HTTPS_DNS_TYPES = ['https', 'h3']
export const TLS_DNS_TYPES = ['tls', 'quic', ...HTTPS_DNS_TYPES]
export const REMOTE_DNS_TYPES = [...PLAIN_DNS_TYPES, ...TLS_DNS_TYPES]
const DNS_QUERY_PATH = '/dns-query'
const DEFAULT_OPTIMISTIC_TIMEOUT = '3d'

export function defaultDnsPort(type: string) {
  if (HTTPS_DNS_TYPES.includes(type)) return '443'
  if (TLS_DNS_TYPES.includes(type)) return '853'
  return PLAIN_DNS_TYPES.includes(type) ? '53' : ''
}

export function activeDnsServers(profile: Profile) {
  return itemsOf(profile, 'dns_server').filter(s => s.extra.enabled &&
    (s.value.type === 'local' || s.value.type === 'fakeip' || REMOTE_DNS_TYPES.includes(s.value.type)))
}

export function dialChoices(profile: Profile, exclude?: Item | null) {
  const outbounds = profile.outbounds.filter(s => s !== exclude && s.value.type !== 'direct' && s.id !== 'global' && s.extra.enabled)
  const resolvers = activeDnsServers(profile).filter(s => s !== exclude && s.value.type !== 'fakeip')
  return {
    outbounds: Object.fromEntries(outbounds.map(s => [label(s), label(s)])),
    resolvers: Object.fromEntries([['', '默认'], ...resolvers.map(s => [label(s), label(s)])]),
  }
}

export function dnsFinalChoices(profile: Profile): Record<string, string> {
  const servers = activeDnsServers(profile)
  return Object.fromEntries([
    ...(servers[0]?.value.type === 'fakeip' ? [] : [['', '第一个 DNS 服务器']]),
    ...servers.filter(s => s.value.type !== 'fakeip').map(s => [label(s), label(s)]),
  ])
}

function fakeipServer(profile: Profile) {
  return itemsOf(profile, 'dns_server').find(s => s.value.type === 'fakeip')
}

export function dnsValues(profile: Profile) {
  const dns = first(profile, 'dns')?.value
  const optimistic = dns?.optimistic
  const fake = fakeipServer(profile)
  const ranges = fake?.value ?? FAKEIP_RANGES
  return {
    final: dns?.final ?? '',
    strategy: dns?.strategy === 'as_is' ? '' : dns?.strategy ?? '',
    optimistic: !dns || (isObject(optimistic) ? !!optimistic.enabled : !!optimistic),
    optimistic_timeout: (isObject(optimistic) && text(optimistic.timeout)) || DEFAULT_OPTIMISTIC_TIMEOUT,
    timeout: dns?.timeout || '10s',
    reverse_mapping: !!dns?.reverse_mapping,
    client_subnet: dns?.client_subnet ?? '',
    disable_cache: !!dns?.disable_cache,
    disable_expire: !!dns?.disable_expire,
    cache_capacity: text(dns?.cache_capacity) || '0',
    fakeip: !!fake,
    tag: fake ? label(fake) : 'fakeip',
    inet4_range: ranges.inet4_range ?? '',
    inet6_range: ranges.inet6_range ?? '',
  }
}
export type DnsValues = ReturnType<typeof dnsValues>

function dnsOptions(v: DnsValues, objectForm: boolean): ConfigValues['dns'] {
  const optimisticTimeout = v.optimistic_timeout.trim()
  const timeout = v.timeout.trim()
  const custom = optimisticTimeout && optimisticTimeout !== DEFAULT_OPTIMISTIC_TIMEOUT
  return {
    final: v.final || undefined,
    strategy: v.strategy || undefined,
    optimistic: objectForm || (v.optimistic && custom)
      ? { enabled: v.optimistic, timeout: v.optimistic && custom ? optimisticTimeout : undefined }
      : v.optimistic,
    timeout: !timeout || timeout === '10s' ? undefined : timeout,
    reverse_mapping: v.reverse_mapping || undefined,
    client_subnet: v.client_subnet.trim() || undefined,
    disable_cache: !v.optimistic && v.disable_cache || undefined,
    disable_expire: !v.optimistic && v.disable_expire || undefined,
    cache_capacity: !v.optimistic && Number(v.cache_capacity) || undefined,
  }
}

function fakeOptions(v: DnsValues) {
  return { type: 'fakeip', tag: v.tag.trim(), inet4_range: v.inet4_range.trim() || undefined, inet6_range: v.inet6_range.trim() || undefined }
}

export function saveDns(profile: Profile, values: DnsValues) {
  const fake = fakeipServer(profile)
  const old = dnsValues(profile)
  const objectForm = isObject(first(profile, 'dns')?.value.optimistic)
  const edits: Edit[] = [singletonEdit(profile, 'dns', dnsOptions(old, objectForm), dnsOptions(values, objectForm))]
  if (values.fakeip) {
    const next = fakeOptions(values)
    edits.push(fake ? editItem(fake, fakeOptions(old), next) : addItem('dns_server', next))
  }
  return applyEdits(profile, edits)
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
