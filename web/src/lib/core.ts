import { queryOptions } from '@tanstack/react-query'

import { addressGroups, DNS_SERVER_MAPS } from '@/lib/address-conditions'
import { headerLines, optionsText, parseOptions, resolverTag, transportKeys, type ClientOptions } from '@/lib/client-fields'
import { nativeRuleUsers, ruleTree } from '@/lib/dns-rule-data'
import { listenOptions, listenValues, type ListenValues } from '@/lib/listen'
import { deleteSections, findOutbound, list } from '@/lib/outbounds'
import { label, type Profile } from '@/lib/policy'
import { applying, flag, getConfig, writeSection, type ConfigSection } from '@/lib/config'

// the core settings: the objects of the sing-box config besides the
// outbounds and the route, each a section of the profile as sing-box has it
// (log, dns, ntp, the DNS servers, the HTTP clients and the API services);
// the Clash API and the cache file, experimental, are of the device, in hako

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic']

export const STRATEGIES: Record<string, string> = {
  prefer_ipv4: '优先 IPv4',
  prefer_ipv6: '优先 IPv6',
  ipv4_only: '仅 IPv4',
  ipv6_only: '仅 IPv6',
}

// FakeIP is managed separately by the FakeIP card.
export const DNS_TYPES: Record<string, string> = {
  local: 'local',
  udp: 'UDP',
  tcp: 'TCP',
  tls: 'TLS',
  quic: 'QUIC',
  https: 'HTTPS',
  h3: 'HTTP/3',
}

// Defaults for a new FakeIP server.
const FAKEIP_RANGES = { inet4_range: '198.18.0.0/15', inet6_range: '2001:2::/48' }
const PLAIN_DNS_TYPES = ['udp', 'tcp']
export const HTTPS_DNS_TYPES = ['https', 'h3']
export const TLS_DNS_TYPES = ['tls', 'quic', ...HTTPS_DNS_TYPES]
export const REMOTE_DNS_TYPES = [...PLAIN_DNS_TYPES, ...TLS_DNS_TYPES]
const DNS_QUERY_PATH = '/dns-query'

export function defaultDnsPort(type: string) {
  if (HTTPS_DNS_TYPES.includes(type)) return '443'
  if (TLS_DNS_TYPES.includes(type)) return '853'
  return PLAIN_DNS_TYPES.includes(type) ? '53' : ''
}

// words joined as Chinese text has them: a space before a Latin one
export function joined(before: string, word: string) {
  return /^[A-Za-z0-9]/.test(word) ? `${before} ${word}` : `${before}${word}`
}

function text(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

function sectionOf(profile: Profile, type: string) {
  return profile.sections.find((section) => section['.type'] === type) ?? null
}

export function sectionsOf(profile: Profile, type: string) {
  return profile.sections.filter((section) => section['.type'] === type)
}

// a duration in one unit, as a field takes it: "30m" is 30 in minutes;
// another duration is kept as it is
export function durationIn(value: string | string[] | undefined, unit: string) {
  const match = new RegExp(`^(\\d+)${unit}$`).exec(text(value))
  return match ? match[1] : text(value)
}

function durationValue(input: string, unit: string) {
  const value = input.trim()
  return /^\d+$/.test(value) ? (Number(value) > 0 ? `${value}${unit}` : '') : value
}

export function validJsonObject(text: string) {
  return parseOptions(text) != null
}

export function validDuration(input: string) {
  return /^(\d*|(\d+(ns|us|µs|ms|s|m|h|d))+)$/.test(input.trim())
}

// JSON dial fields refer to the same outbound and DNS tags across clients.
export function dialChoices(profile: Profile, exclude?: ConfigSection | null) {
  const outbounds = profile.outbounds.filter((section) => section !== exclude && section.type !== 'direct' && section['.name'] !== 'global' && section.enabled !== '0')
  const resolvers = activeDnsServers(profile).filter((server) => server !== exclude && server.type !== 'fakeip')
  return {
    outbounds: Object.fromEntries(outbounds.map((section) => [label(section), label(section)])),
    resolvers: Object.fromEntries([['', '默认'], ...resolvers.map((server) => [label(server), label(server)])]),
  }
}

// The dial object takes precedence over older form values. Selectors
// and the JSON object both use sing-box tags.
function dialValues(profile: Profile, section: ConfigSection | null) {
  const dial = parseOptions(text(section?.dial_fields))
  if (dial && section?.detour && !('detour' in dial)) {
    const outbound = findOutbound(profile, text(section.detour))
    if (outbound?.type !== 'direct') dial.detour = outbound ? label(outbound) : text(section.detour)
  }
  if (dial && section?.domain_resolver && !('domain_resolver' in dial)) {
    const server = sectionsOf(profile, 'dns_server').find((item) => item['.name'] === section.domain_resolver)
    dial.domain_resolver = server ? label(server) : text(section.domain_resolver)
  }
  return dial
}

// a reference to a section by name or tag
function refersTo(section: ConfigSection) {
  return (refs: string | string[] | undefined) => list(refs).some((ref) => ref === section['.name'] || ref === section.tag)
}

// log

export type LogValues = { disabled: boolean; level: string; timestamp: boolean }

export function logValues(profile: Profile): LogValues {
  const log = sectionOf(profile, 'log')
  return { disabled: log?.disabled === '1', level: text(log?.level) || 'warn', timestamp: log?.timestamp !== '0' }
}

export async function saveLog(profile: Profile, values: LogValues) {
  await applying(profile.config, () =>
    writeSection(
      profile.config,
      sectionOf(profile, 'log'),
      'log',
      { disabled: values.disabled ? '1' : '', level: values.level, timestamp: values.timestamp ? '1' : '0' },
      'log',
    ),
  )
}

// DNS

const DEFAULT_OPTIMISTIC_TIMEOUT = '3d'

export type DnsSettings = {
  final: string
  strategy: string
  optimistic: boolean
  optimistic_timeout: string
  timeout: string
  reverse_mapping: boolean
  client_subnet: string
  disable_cache: boolean
  disable_expire: boolean
  cache_capacity: string
}

// Creating a FakeIP server never changes which rules use it.
export type DnsValues = DnsSettings & {
  fakeip: boolean
  tag: string
  inet4_range: string
  inet6_range: string
}

export function fakeipServer(profile: Profile) {
  return sectionsOf(profile, 'dns_server').find((section) => section.type === 'fakeip') ?? null
}

export function dnsValues(profile: Profile): DnsValues {
  const dns = sectionOf(profile, 'dns')
  const final = text(dns?.final)
  const servers = activeDnsServers(profile)
  const selected = final ? servers.find((item) => item['.name'] === final) ?? servers.find((item) => item.tag === final) : undefined
  const disableCache = flag(dns?.disable_cache)
  const disableExpire = flag(dns?.disable_expire)
  const fake = fakeipServer(profile)
  // Preserve single-stack configurations. Defaults apply only to a new server.
  const ranges = fake ?? FAKEIP_RANGES
  return {
    final: selected?.['.name'] ?? final,
    strategy: dns?.strategy === 'as_is' ? '' : text(dns?.strategy),
    optimistic: !dns || flag(dns.optimistic),
    optimistic_timeout: text(dns?.optimistic_timeout) || DEFAULT_OPTIMISTIC_TIMEOUT,
    timeout: text(dns?.timeout) || '10s',
    reverse_mapping: flag(dns?.reverse_mapping),
    client_subnet: text(dns?.client_subnet),
    disable_cache: disableCache,
    disable_expire: disableExpire,
    cache_capacity: text(dns?.cache_capacity) || '0',
    fakeip: !!fake,
    tag: fake ? label(fake) : 'fakeip',
    inet4_range: text(ranges.inet4_range),
    inet6_range: text(ranges.inet6_range),
  }
}

// Match the order and types that generate.uc puts in dns.servers.
export function activeDnsServers(profile: Profile) {
  return sectionsOf(profile, 'dns_server').filter((server) =>
    server.enabled !== '0' && (server.type === 'local' || server.type === 'fakeip' || REMOTE_DNS_TYPES.includes(String(server.type))),
  )
}

export function dnsFinalChoices(profile: Profile): Record<string, string> {
  const servers = activeDnsServers(profile)
  // An omitted final means the actual first server. sing-box won't skip FakeIP.
  return Object.fromEntries([
    ...(servers[0]?.type === 'fakeip' ? [] : [['', '第一个 DNS 服务器']]),
    ...servers.filter((server) => server.type !== 'fakeip').map((server) => [server['.name'], label(server)]),
  ])
}

// Keep the kernel defaults implicit. Empty form values are removed on save.
export function dnsOptions(values: DnsSettings) {
  const optimisticTimeout = values.optimistic_timeout.trim()
  const timeout = values.timeout.trim()
  const capacity = values.cache_capacity.trim()
  return {
    final: values.final,
    strategy: values.strategy,
    optimistic: values.optimistic ? '1' : '0',
    optimistic_timeout: values.optimistic && optimisticTimeout !== DEFAULT_OPTIMISTIC_TIMEOUT ? optimisticTimeout : '',
    timeout: timeout === '10s' ? '' : timeout,
    reverse_mapping: values.reverse_mapping ? '1' : '',
    client_subnet: values.client_subnet.trim(),
    disable_cache: !values.optimistic && values.disable_cache ? '1' : '',
    disable_expire: !values.optimistic && values.disable_expire ? '1' : '',
    cache_capacity: !values.optimistic && capacity !== '0' ? capacity : '',
  }
}

export async function saveDns(profile: Profile, values: DnsValues) {
  const fake = fakeipServer(profile)
  const tag = values.tag.trim()
  if (fake && label(fake) !== tag) {
    const users = dnsServerUsers(profile, fake, 'rename')
    if (users.length) throw new Error(`请先修改引用原标签的配置：${users.join('、')}`)
  }
  await applying(profile.config, async () => {
    // Compare against the same form normalization as the original. Kernel
    // defaults, explicit false and hidden cache settings must survive a TTL edit.
    const original = sectionOf(profile, 'dns')
    const baseline: Record<string, string> = dnsOptions(dnsValues(profile))
    const changes = Object.entries(dnsOptions(values)).filter(([key, value]) => !original || baseline[key] !== value)
    if (changes.length) await writeSection(profile.config, original, 'dns', Object.fromEntries(changes), 'dns')
    if (values.fakeip && (!fake || label(fake) !== tag || text(fake.inet4_range) !== values.inet4_range.trim() || text(fake.inet6_range) !== values.inet6_range.trim())) {
      await writeSection(
        profile.config,
        fake,
        'dns_server',
        { type: 'fakeip', tag, inet4_range: values.inet4_range.trim(), inet6_range: values.inet6_range.trim() },
        'fakeip',
      )
    }
  })
}

export type DnsServerValues = {
  tag: string
  type: string
  prefer_go: boolean
  neighbor_domain: string[]
  tls: ClientOptions | null
  dial: ClientOptions | null
  server: string
  server_port: string
  path: string
  headers: string[]
}

export function dnsServerDetour(profile: Profile, section: ConfigSection) {
  return String(dialValues(profile, section)?.detour || '')
}

function dnsTlsValues(section: ConfigSection | null) {
  const tls = parseOptions(text(section?.tls_fields))
  if (!tls) return null
  // Encrypted DNS always uses TLS. Keep enabled switches inside ECH, uTLS and Reality.
  delete tls.enabled
  if (section?.tls_server_name && !('server_name' in tls)) tls.server_name = text(section.tls_server_name)
  if (flag(section?.tls_insecure) && !('insecure' in tls)) tls.insecure = true
  return tls
}

export function dnsServerValues(profile: Profile, section: ConfigSection | null): DnsServerValues {
  const type = text(section?.type) || 'udp'
  return {
    tag: section ? label(section) : '',
    type,
    prefer_go: flag(section?.prefer_go),
    neighbor_domain: list(section?.neighbor_domain),
    tls: dnsTlsValues(section),
    dial: dialValues(profile, section),
    server: text(section?.server),
    server_port: text(section?.server_port) || defaultDnsPort(type),
    path: text(section?.path) || DNS_QUERY_PATH,
    headers: list(section?.headers),
  }
}

export async function saveDnsServer(profile: Profile, section: ConfigSection | null, values: DnsServerValues) {
  const local = values.type === 'local'
  const remote = REMOTE_DNS_TYPES.includes(values.type)
  const encrypted = TLS_DNS_TYPES.includes(values.type)
  const https = HTTPS_DNS_TYPES.includes(values.type)
  const { dial, tls } = values
  if (encrypted && !tls) throw new Error('DNS TLS 字段格式错误')
  if (!dial) throw new Error('DNS 拨号字段格式错误')
  const port = values.server_port.trim() || defaultDnsPort(values.type)
  if (section && values.tag.trim() !== label(section)) {
    const users = dnsServerUsers(profile, section, 'rename')
    if (users.length) throw new Error(`请先修改引用原标签的配置：${users.join('、')}`)
  }
  if (section?.type === 'local' && !local && routeUsesDnsServer(profile, label(section))) {
    throw new Error('请先修改路由规则中引用该服务器的 dns_server_address 或 dns_search_domain')
  }
  await applying(profile.config, () =>
    writeSection(
      profile.config,
      section,
      'dns_server',
      {
        tag: values.tag.trim(),
        type: values.type,
        prefer_go: local && values.prefer_go ? '1' : '',
        neighbor_domain: local ? values.neighbor_domain.map((item) => item.trim()).filter(Boolean) : [],
        server: remote ? values.server.trim() : '',
        server_port: remote ? port : '',
        path: https ? values.path.trim() || DNS_QUERY_PATH : '',
        headers: https ? headerLines(values.headers) : [],
        tls_fields: encrypted && tls ? optionsText(tls) : '',
        dial_fields: optionsText(dial),
        // Older settings were folded into the two objects when the form opened.
        tls_server_name: '',
        tls_insecure: '',
        detour: '',
        domain_resolver: '',
      },
      `dns_${Date.now()}`,
    ),
  )
}

// DNS map keys are tags, including those in imported logical subrules.
function routeUsesDnsServer(profile: Profile, tag: string) {
  return profile.sections.some((section) => {
    if (section['.type'] !== 'route_rule' && section['.type'] !== 'route_subrule') return false
    const nodes = section.json ? ruleTree(jsonFields(section.json)) : [section]
    return nodes.some((node) => DNS_SERVER_MAPS.some((key) =>
      node[key] && addressGroups(node[key]).some((group) => group.key === tag)))
  })
}

// Direct references are updated by the backend. Check embedded references separately.
export function dnsServerUsers(profile: Profile, server: ConfigSection, action: 'delete' | 'rename' = 'delete') {
  const tag = label(server)
  const refers = action === 'delete' ? refersTo(server) : (ref: ConfigSection[string]) => ref === tag && tag !== server['.name']
  const users: string[] = []
  const [first, second] = activeDnsServers(profile)
  if (action === 'delete' && !sectionOf(profile, 'dns')?.final && first === server && second?.type === 'fakeip') {
    users.push('删除后 fakeip 会成为默认 DNS 服务器，请先为 final 选择其他服务器')
  }
  let rules = nativeRuleUsers(profile, server)
  for (const section of profile.sections) {
    if (section === server) continue
    const type = section['.type']
    if (type === 'dns' && refers(section.final)) users.push('DNS：默认 DNS 服务器')
    if (type === 'route' && refers(section.default_domain_resolver)) users.push('路由：默认域名解析服务器')
    if (type === 'route_rule' && section.action === 'resolve' && refers(section.server)) users.push('路由规则：resolve')
    if (type === 'dns_rule' && refers(section.server)) rules++
    if (type === 'dns_server' || type === 'ntp' || type === 'http_client' || type === 'outbound') {
      const resolver = resolverTag(jsonFields(section.dial_fields))
      if (resolver == null ? refers(section.domain_resolver) : resolver === tag) {
        const owner = { dns_server: 'DNS 服务器', http_client: 'HTTP 客户端', outbound: '出站' }
        users.push(type === 'ntp' ? 'NTP：域名解析' : `${owner[type]} ${label(section)}：域名解析`)
      }
    }
  }
  if (rules) users.push(`DNS 规则 ${rules} 条`)
  if (routeUsesDnsServer(profile, tag)) users.push('路由规则：DNS 服务器地址或搜索域')
  return users
}

// Keep the TLS and dial objects intact until saving the edited fields.
export type HttpClientValues = {
  tag: string
  version: string
  noFallback: boolean
  headers: string[]
  transport: ClientOptions
  tls: ClientOptions | null
  dial: ClientOptions | null
}

function jsonFields(value: ConfigSection[string] | undefined): ClientOptions {
  return parseOptions(text(value)) ?? {}
}

export function httpClientValues(profile: Profile, section: ConfigSection | null): HttpClientValues {
  const transport: ClientOptions = {}
  for (const key of transportKeys('3')) {
    const value = text(section?.[key])
    if (value) transport[key] = key === 'disable_path_mtu_discovery' ? flag(value) : value
  }
  const dial = parseOptions(text(section?.dial_fields))
  // Use the tag in both the selectors and the JSON, as sing-box expects.
  if (dial && typeof dial.detour === 'string') {
    const outbound = profile.outbounds.find((other) => label(other) === dial.detour || other['.name'] === dial.detour)
    if (outbound) dial.detour = label(outbound)
  }
  return {
    tag: text(section?.tag),
    version: text(section?.version) || '2',
    noFallback: flag(section?.disable_version_fallback),
    headers: list(section?.headers),
    transport,
    tls: parseOptions(text(section?.tls_fields)),
    dial,
  }
}

export function httpClientOptions(values: HttpClientValues) {
  const { tls, dial } = values
  if (!tls || !dial) throw new Error('TLS 和拨号字段必须是 JSON 对象')
  const options: Record<string, string | string[]> = {
    tag: values.tag.trim(),
    version: values.version,
    disable_version_fallback: values.noFallback ? '1' : '',
    headers: headerLines(values.headers),
    tls_fields: optionsText(tls),
    dial_fields: optionsText(dial),
  }
  // Leave dormant options alone. The generator emits only the selected version.
  for (const key of transportKeys(values.version)) {
    const value = values.transport[key]
    options[key] = typeof value === 'boolean' ? (value ? '1' : '') : String(value ?? '').trim()
  }
  return options
}

export async function saveHttpClient(profile: Profile, section: ConfigSection | null, values: HttpClientValues) {
  const options = httpClientOptions(values)
  await applying(profile.config, () => writeSection(profile.config, section, 'http_client', options, `http_client_${Date.now()}`))
}

export function httpClientUsers(profile: Profile, client: ConfigSection) {
  const refers = refersTo(client)
  const users: string[] = []
  for (const section of profile.sections) {
    const type = section['.type']
    if (type === 'route' && refers(section.default_http_client)) users.push('路由：默认 HTTP 客户端')
    if (type === 'rule_set' && refers(section.http_client)) users.push(`规则集 ${label(section)}：下载方式`)
    if (type === 'outbound' && refers(section.realm_http_client)) users.push(`节点 ${label(section)}：Realm`)
    if (type === 'service' && refers(section.dashboard_http_client)) users.push(`API ${label(section)}：面板下载`)
  }
  return users
}

// The API generator merges extra_fields last. Read the effective listener
// even when an older profile overrides the address or port there.

export type ServiceValues = {
  enabled: boolean
  listener: ListenValues
  secret: string
  origins: string[]
  privateNetwork: boolean
  dashboard: boolean
  dashboardPath: string
  dashboardUrl: string
  dashboardClient: string
  // hours
  dashboardInterval: string
}

// where a dashboard is kept, across reboots and upgrades as /etc/hako is,
// and sing-box downloads it from
export const DASHBOARD_PATH = '/etc/hako/dashboard'
export const DASHBOARD_URL = 'https://github.com/SagerNet/sing-box-dashboard/archive/refs/heads/gh-pages.zip'

// The initial form is a draft. Only enabling and saving it starts a listener.
export function serviceValues(section: ConfigSection | null): ServiceValues {
  return {
    enabled: !!section && section.enabled !== '0',
    listener: listenValues({
      listen: text(section?.listen),
      listen_port: section ? text(section.listen_port) : '9091',
      ...jsonFields(section?.extra_fields),
    }),
    secret: text(section?.secret),
    origins: list(section?.access_control_allow_origin),
    privateNetwork: section?.access_control_allow_private_network === '1',
    dashboard: section?.dashboard === '1',
    dashboardPath: section ? text(section.dashboard_path) : DASHBOARD_PATH,
    dashboardUrl: section ? text(section.dashboard_download_url) : DASHBOARD_URL,
    dashboardClient: text(section?.dashboard_http_client),
    dashboardInterval: section ? durationIn(section.dashboard_update_interval, 'h') : '24',
  }
}

export async function saveService(profile: Profile, section: ConfigSection | null, values: ServiceValues) {
  if (!validJsonObject(text(section?.extra_fields))) throw new Error('现有 extra_fields 不是有效的 JSON 对象，无法保存监听设置')
  const { listen, listen_port, ...extra } = listenOptions(values.listener, jsonFields(section?.extra_fields))
  await applying(profile.config, () =>
    writeSection(
      profile.config,
      section,
      'service',
      {
        enabled: values.enabled ? '' : '0',
        listen: String(listen),
        listen_port: String(listen_port),
        extra_fields: Object.keys(extra).length ? JSON.stringify(extra, null, 2) : '',
        secret: values.secret,
        access_control_allow_origin: values.origins.flatMap((row) => row.split(/[\s,]+/)).filter(Boolean),
        access_control_allow_private_network: values.privateNetwork ? '1' : '',
        dashboard: values.dashboard ? '1' : '',
        // kept while the dashboard is off
        dashboard_path: values.dashboardPath.trim(),
        dashboard_download_url: values.dashboardUrl.trim(),
        dashboard_http_client: values.dashboardClient,
        dashboard_update_interval: durationValue(values.dashboardInterval, 'h'),
      },
      `service_${Date.now()}`,
    ),
  )
}

// a section of the profile deleted, as nothing uses it; what refers to an
// anonymous one after it takes its new name
export async function deleteProfileSection(profile: Profile, section: ConfigSection) {
  if (section['.type'] === 'http_client') {
    // Recheck at confirmation time in case another tab deleted a client.
    const current = await getConfig(profile.config)
    if (!current.some((other) => other['.type'] === 'http_client' && other['.name'] !== section['.name'])) {
      throw new Error('至少需要保留一个 HTTP 客户端')
    }
  }
  await applying(profile.config, () => deleteSections(profile, [section]))
}

// NTP

export type NtpValues = {
  enabled: boolean
  server: string
  server_port: string
  interval: string
  dial: ClientOptions | null
}

export function ntpValues(profile: Profile): NtpValues {
  const ntp = sectionOf(profile, 'ntp')
  return {
    enabled: flag(ntp?.enabled),
    server: text(ntp?.server) || 'time.apple.com',
    server_port: text(ntp?.server_port) || '123',
    interval: text(ntp?.interval) || '30m',
    dial: dialValues(profile, ntp),
  }
}

export async function saveNtp(profile: Profile, values: NtpValues) {
  if (!values.dial) throw new Error('NTP 拨号字段格式错误')
  const dialFields = optionsText(values.dial)
  await applying(profile.config, () =>
    writeSection(
      profile.config,
      sectionOf(profile, 'ntp'),
      'ntp',
      {
        enabled: values.enabled ? '1' : '0',
        server: values.server.trim(),
        server_port: values.server_port.trim(),
        interval: values.interval.trim(),
        dial_fields: dialFields,
        // Keep one source of truth so clearing a field also clears old references.
        detour: '',
        domain_resolver: '',
      },
      'ntp',
    ),
  )
}

// experimental: the Clash API and the cache file, of the device

export type ExperimentalValues = {
  controller: string
  secret: string
  uiPath: string
  uiUrl: string
  uiDetour: string
  origins: string[]
  privateNetwork: boolean
  cache: boolean
  cachePath: string
  cacheId: string
  storeFakeip: boolean
  storeDns: boolean
  bufferSize: string
  flushInterval: string
}

export const experimentalQuery = queryOptions({
  queryKey: ['hako', 'experimental'],
  queryFn: async (): Promise<ExperimentalValues> => {
    const local = await getConfig('hako')
    const clash = local.find(s => s['.name'] === 'clash_api')
    const cache = local.find(s => s['.name'] === 'cache_file')
    return {
      controller: text(clash?.external_controller),
      secret: text(clash?.secret),
      uiPath: text(clash?.external_ui),
      uiUrl: text(clash?.external_ui_download_url),
      uiDetour: text(clash?.external_ui_download_detour),
      origins: list(clash?.access_control_allow_origin),
      privateNetwork: flag(clash?.access_control_allow_private_network),
      cache: flag(cache?.enabled),
      cachePath: text(cache?.path),
      cacheId: text(cache?.cache_id),
      storeFakeip: flag(cache?.store_fakeip),
      storeDns: flag(cache?.store_dns),
      bufferSize: text(cache?.buffer_size),
      flushInterval: text(cache?.flush_interval),
    }
  },
})

export async function saveExperimental(values: ExperimentalValues) {
  const sections = await getConfig('hako')
  const find = (name: string) => sections.find((section) => section['.name'] === name) ?? null
  await applying('hako', async () => {
    await writeSection(
      'hako',
      find('clash_api'),
      'experimental',
      {
        external_controller: values.controller.trim(),
        secret: values.secret,
        external_ui: values.uiPath.trim(),
        external_ui_download_url: values.uiUrl.trim(),
        external_ui_download_detour: values.uiDetour,
        access_control_allow_origin: values.origins.map((origin) => origin.trim()).filter(Boolean),
        access_control_allow_private_network: values.privateNetwork ? '1' : '',
      },
      'clash_api',
    )
    await writeSection(
      'hako',
      find('cache_file'),
      'experimental',
      {
        enabled: values.cache ? '1' : '0',
        // kept while the cache file is off
        path: values.cachePath.trim(),
        cache_id: values.cacheId.trim(),
        store_fakeip: values.storeFakeip ? '1' : '',
        store_dns: values.storeDns ? '1' : '0',
        buffer_size: values.bufferSize.trim(),
        flush_interval: values.flushInterval.trim(),
      },
      'cache_file',
    )
  })
}
