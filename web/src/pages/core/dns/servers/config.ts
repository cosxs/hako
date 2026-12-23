import { z } from 'zod'

import { headerError, headerOptions, headerRows, isObject, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import { addItem, deleteItem, editItem, first, itemsOf, list, text, type Item } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { dialErrors, dialValues, resolverTag } from '@/lib/dial'
import { activeDnsServers, providesDnsConfig, REMOTE_DNS_TYPES } from '@/lib/dns-choices'
import { endpointChoices, label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { dnsRuleReferences } from '@/lib/rule-references'
import { QUIC_TLS_GROUPS, tlsErrors, tlsOptions } from '@/lib/tls'
import type { ConfigValues } from '@/sing-box/config'

const PLAIN_DNS_TYPES = ['udp', 'tcp']
export const HTTPS_DNS_TYPES = ['https', 'h3']
export const TLS_DNS_TYPES = ['tls', 'quic', ...HTTPS_DNS_TYPES]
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
  endpoint: string
  accept_default_resolvers: boolean
  accept_search_domain: boolean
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
    endpoint: v?.endpoint ?? '',
    accept_default_resolvers: !!v?.accept_default_resolvers,
    accept_search_domain: !!v?.accept_search_domain,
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
  if (v.type === 'tailscale') return {
    type: v.type, tag: v.tag.trim(), endpoint: v.endpoint,
    accept_default_resolvers: v.accept_default_resolvers || undefined,
    accept_search_domain: v.accept_search_domain || undefined,
  }
  const common = { ...v.dial, type: v.type, tag: v.tag.trim() }
  if (v.type === 'local') {
    const domains = v.neighbor_domain.map(s => s.trim()).filter(Boolean)
    return { ...common, prefer_go: v.prefer_go || undefined, neighbor_domain: domains.length ? domains : undefined }
  }
  if (!Object.hasOwn(REMOTE_DNS_TYPES, v.type)) return common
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

export function saveDnsServer(profile: Profile, section: Item<'dns_server'> | null, values: DnsServerValues) {
  if (section && isBuiltinServer(section))
    throw new Error('内置 DNS 服务器不能更换类型')
  if (section && providesDnsConfig(section.value.type) && !providesDnsConfig(values.type)) {
    const [ref] = dnsRuleReferences(profile, label(section)).conditions
    if (ref) throw new Error('请先修改' + (ref.kind === 'dns_rule' ? ' DNS 规则' : '路由规则') + '中引用该服务器的 ' + ref.key)
  }
  const next = serverOptions(values)
  return applyEdits(profile, section ? editItem(section, serverOptions(dnsServerValues(section)), next) : addItem('dns_server', next))
}

export function dnsServerUsers(profile: Profile, server: Item<'dns_server'>) {
  const tag = label(server)
  const users: string[] = []
  const [a, b] = activeDnsServers(profile)
  const dns = first(profile, 'dns')?.value
  if (!dns?.final && a?.id === server.id && b?.value.type === 'fakeip') {
    users.push('删除后 Fake IP 会排在首位，请先为 dns.final 选择其他服务器')
  }
  if (dns?.final === tag) users.push('内核设置 → DNS → DNS 设置 → final')
  const resolver = first(profile, 'route')?.value.default_domain_resolver
  if ((isObject(resolver) ? resolver.server : resolver) === tag) users.push('路由规则 → 设置 → default_domain_resolver')
  const { count, resolve, conditions } = dnsRuleReferences(profile, tag)
  if (resolve) users.push('路由规则：resolve')
  for (const item of profile.items) {
    if (item.kind === 'dns_server' && item.id === server.id) continue
    if (![item.value, item.value.derp_dialer, item.value.wireguard_dialer].some(d => isObject(d) && resolverTag(d) === tag)) continue
    if (item.kind === 'ntp') users.push('NTP：域名解析')
    else if (item.kind === 'dns_server' || item.kind === 'http_client' || item.kind === 'outbound' || item.kind === 'endpoint') {
      const owner = { dns_server: 'DNS 服务器', http_client: 'HTTP 客户端', outbound: '出站', endpoint: '端点' }
      users.push(`${owner[item.kind]} ${label(item)}：域名解析`)
    }
  }
  if (count) users.push(`DNS 规则 ${count} 条`)
  if (conditions.some(ref => ref.kind === 'route_rule')) users.push('路由规则：DNS 服务器地址或搜索域')
  return users
}

export function splitDnsServers(profile: Profile) {
  const servers = itemsOf(profile, 'dns_server')
  return { builtin: servers.filter(isBuiltinServer), custom: servers.filter(s => !isBuiltinServer(s)) }
}

export function isBuiltinServer(item: Item<'dns_server'>) {
  return item.value.type === 'fakeip'
}

export function deleteDnsServer(profile: Profile, section: Item<'dns_server'>) {
  if (isBuiltinServer(section)) throw new Error('内置 DNS 服务器不能删除')
  const users = dnsServerUsers(profile, section)
  if (users.length) throw new Error(users[0])
  return applyEdits(profile, deleteItem(section))
}

const ipAddress = z.union([z.ipv4(), z.ipv6()])

export const dnsTabs = { basic: '基础', tls: 'TLS', dial: '拨号字段' } as const
export type DnsServerTab = keyof typeof dnsTabs

export function dnsServerTabs(type: string): DnsServerTab[] {
  if (type === 'tailscale') return ['basic']
  return TLS_DNS_TYPES.includes(type) ? ['basic', 'tls', 'dial'] : ['basic', 'dial']
}

export function dnsServerErrors(profile: Profile, section: Item<'dns_server'> | null, value: DnsServerValues) {
  const basic: OptionErrors = {}
  const { type, dial } = value
  const tag = value.tag.trim()
  if (!tag) basic.tag = '请填写 DNS 服务器名称'
  else if (itemsOf(profile, 'dns_server').some(other => other.id !== section?.id && label(other) === tag))
    basic.tag = '该名称已被使用'
  if (type === 'local' && value.neighbor_domain.some(item => item.trim() && !item.trim().startsWith('.')))
    basic.neighbor_domain = '域名后缀必须以 . 开头，如 .lan 或 .'

  if (type === 'tailscale') {
    if (!Object.hasOwn(endpointChoices(profile, 'tailscale'), value.endpoint))
      basic.endpoint = '请选择已启用的 Tailscale 端点'
    else if (itemsOf(profile, 'dns_server').some(other => other.id !== section?.id && other.extra.enabled &&
        other.value.type === 'tailscale' && other.value.endpoint === value.endpoint))
      basic.endpoint = '该端点已绑定其他 Tailscale DNS 服务器'
  }
  const resolver = resolverTag(dial)
  if (Object.hasOwn(REMOTE_DNS_TYPES, type)) {
    const server = value.server.trim()
    if (!server) basic.server = '请填写 DNS 服务器地址'
    else if (!dial.detour && !resolver && !ipAddress.safeParse(server).success)
      basic.server = '直连域名时，请在「拨号字段」中选择 domain_resolver'
    const port = value.server_port.trim()
    if (port && !(/^\d+$/.test(port) && Number(port) > 0 && Number(port) < 65536))
      basic.server_port = '端口范围为 1–65535'
    const headers = HTTPS_DNS_TYPES.includes(type) && headerError(value.headers)
    if (headers) basic.headers = headers
  }
  const errors: Record<DnsServerTab, OptionErrors> = {
    basic,
    tls: TLS_DNS_TYPES.includes(type) ? tlsErrors(value.tls, dnsTlsGroups(type)) : {},
    dial: type === 'tailscale' ? {} : dialErrors(dial),
  }
  if (type !== 'tailscale' && tag && resolver === tag) errors.dial.domain_resolver = '不能选择当前 DNS 服务器'
  const first = dnsServerTabs(type).find(tab => Object.keys(errors[tab]).length > 0)
  return { errors, first }
}

const fakeip4 = z.cidrv4()
const fakeip6 = z.cidrv6().regex(/\/\d+$/)

// sing-box needs at least two host bits in each configured pool.
function rangeError(input: string, family: 4 | 6) {
  const cidr = input.trim()
  if (!cidr) return
  const schema = family === 4 ? fakeip4 : fakeip6
  if (!schema.safeParse(cidr).success) return `请填写有效的 IPv${family} CIDR 地址段`
  const max = family === 4 ? 30 : 126
  if (Number(cidr.split('/')[1]) > max) return `IPv${family} 前缀长度不能超过 /${max}`
}

export function fakeipValues(section: Item<'dns_server'> | null) {
  const ranges = section?.value ?? { inet4_range: '198.18.0.0/15', inet6_range: '2001:2::/48' }
  return {
    tag: section ? label(section) : 'Fake IP',
    inet4_range: ranges.inet4_range ?? '',
    inet6_range: ranges.inet6_range ?? '',
  }
}

export type FakeipValues = ReturnType<typeof fakeipValues>

export function fakeipSchema(profile: Profile, section: Item<'dns_server'> | null) {
  const servers = itemsOf(profile, 'dns_server').filter(s => s.id !== section?.id)
  return z.object({ tag: z.string(), inet4_range: z.string(), inet6_range: z.string() })
    .superRefine((value, context) => {
      const fail = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
      const tag = value.tag.trim()
      if (!tag) fail('tag', '请填写 FakeIP 服务器名称')
      else if (servers.some((server) => label(server) === tag)) fail('tag', '该名称已被使用')
      if (!value.inet4_range.trim() && !value.inet6_range.trim()) {
        fail('inet4_range', '请至少填写一个 IPv4 或 IPv6 地址段')
      }
      const error4 = rangeError(value.inet4_range, 4)
      const error6 = rangeError(value.inet6_range, 6)
      if (error4) fail('inet4_range', error4)
      if (error6) fail('inet6_range', error6)
    })
}

function fakeOptions(v: FakeipValues) {
  return { type: 'fakeip', tag: v.tag.trim(), inet4_range: v.inet4_range.trim() || undefined, inet6_range: v.inet6_range.trim() || undefined }
}

export function saveFakeip(profile: Profile, section: Item<'dns_server'> | null, values: FakeipValues) {
  const next = fakeOptions(values)
  return applyEdits(profile, section
    ? editItem(section, fakeOptions(fakeipValues(section)), next)
    : addItem('dns_server', next))
}
