import { z } from 'zod'

// JSON keys stay in sing-box spelling. Nested groups edit one child object
// at a time, leaving keys that don't have a control untouched.
export type ClientOptions = Record<string, unknown>
export type OptionErrors = Record<string, string>

export function udpOverTcpErrors(options: ClientOptions): OptionErrors {
  if (options.enabled && !['1', '2'].includes(String(options.version ?? 2)))
    return { version: '请选择版本 1 或 2' }
  return {}
}

export function multiplexErrors(options: ClientOptions): OptionErrors {
  const errors: OptionErrors = {}
  if (!options.enabled) return errors
  if (options.protocol && !['h2mux', 'smux', 'yamux'].includes(String(options.protocol)))
    errors.protocol = '请选择多路复用协议'
  for (const key of ['max_connections', 'min_streams', 'max_streams']) {
    const value = options[key]
    if (value != null && value !== '' && (!Number.isSafeInteger(value) || Number(value) < 0))
      errors[key] = '请填写非负整数'
  }
  if (options.max_streams && (options.min_streams || options.max_connections))
    errors.max_streams = '请先清空 max_connections 和 min_streams'
  const brutal = options.brutal
  if (isObject(brutal) && brutal.enabled) {
    for (const key of ['up_mbps', 'down_mbps'])
      if (!Number.isSafeInteger(brutal[key]) || Number(brutal[key]) <= 0)
        errors[`brutal.${key}`] = '请填写大于 0 的整数'
  }
  return errors
}

// DNS over HTTPS and HTTP clients both store one Name: value pair per row.
export function headerError(lines: string[]) {
  if (lines.some((line) => line.trim() && !/^[^:\s][^:]*:.*$/.test(line.trim()))) return '请使用 Name: value 格式'
}

export function headerLines(lines: string[]) {
  return lines.map((line) => line.trim()).filter(Boolean)
}

export function parseOptions(text: string): ClientOptions | null {
  if (!text.trim()) return {}
  try {
    const parsed = JSON.parse(text)
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function isObject(value: unknown): value is ClientOptions {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export const HTTP2_KEYS = ['idle_timeout', 'keep_alive_period', 'stream_receive_window', 'connection_receive_window', 'max_concurrent_streams']
export const QUIC_KEYS = ['initial_packet_size', 'disable_path_mtu_discovery']

export function transportKeys(version: string) {
  if (version === '1') return []
  return version === '3' ? [...HTTP2_KEYS, ...QUIC_KEYS] : HTTP2_KEYS
}

export function resolverTag(options: ClientOptions) {
  const resolver = options.domain_resolver
  return isObject(resolver) ? resolver.server : resolver
}

// Lists keep empty rows until save. Keep line breaks in certificates and keys.
export function optionsText(options: ClientOptions) {
  const clean = JSON.stringify(options, (key, value) => {
    if (Array.isArray(value) && ['alpn', 'cipher_suites', 'curve_preferences', 'certificate_sha256', 'certificate_public_key_sha256'].includes(key)) {
      const items = value.map((v) => typeof v === 'string' ? v.trim() : v).filter((v) => v !== '')
      return items.length ? items : undefined
    }
    return value
  }, 2)
  return clean === '{}' ? '' : clean
}

export const duration = /^(?:0|[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h|d))+)$/
const size = /^\d+(?: *[kmgtpe]b?| *b)?$/i
const ipv4 = z.union([z.ipv4(), z.cidrv4()])
const ipv6 = z.union([z.ipv6(), z.cidrv6()])

function durations(options: ClientOptions, keys: string[], errors: OptionErrors) {
  for (const key of keys) {
    const value = options[key]
    if (value != null && value !== '' && !duration.test(String(value).trim())) errors[key] = '请填写带单位的时间，如 30s 或 5m'
  }
}

export function transportErrors(options: ClientOptions, version: string): OptionErrors {
  const errors: OptionErrors = {}
  if (version === '1') return errors
  durations(options, ['idle_timeout', 'keep_alive_period'], errors)
  for (const key of ['stream_receive_window', 'connection_receive_window']) {
    if (options[key] && !size.test(String(options[key]).trim())) errors[key] = '请填写字节数或带单位的大小，如 6 MB'
  }
  for (const key of ['max_concurrent_streams', 'initial_packet_size']) {
    if (key === 'initial_packet_size' && version !== '3') continue
    const value = String(options[key] ?? '').trim()
    if (value && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) errors[key] = '请填写非负整数'
  }
  return errors
}

export function tlsErrors(options: ClientOptions): OptionErrors {
  const errors: OptionErrors = {}
  durations(options, ['handshake_timeout', 'fragment_fallback_delay'], errors)
  if (options.min_version && options.max_version && Number(options.max_version) < Number(options.min_version)) {
    errors.max_version = '最高版本不能低于最低版本'
  }
  return errors
}

export function resolverErrors(resolver: ClientOptions): OptionErrors {
  const errors: OptionErrors = {}
  const timeout = String(resolver.timeout ?? '').trim()
  if (timeout && (!duration.test(timeout) || timeout.startsWith('-'))) errors.timeout = '请填写带单位的时间，如 10s 或 500ms'
  const ttl = resolver.rewrite_ttl
  if (ttl != null && (!Number.isInteger(ttl) || Number(ttl) < 0 || Number(ttl) > 0xffffffff)) {
    errors.rewrite_ttl = '请填写 32 位无符号整数'
  }
  if (resolver.client_subnet && !ipv4.safeParse(resolver.client_subnet).success && !ipv6.safeParse(resolver.client_subnet).success) {
    errors.client_subnet = '请填写 IP 地址或前缀'
  }
  return errors
}

export function dialErrors(options: ClientOptions): OptionErrors {
  const errors: OptionErrors = {}
  durations(options, ['connect_timeout', 'tcp_keep_alive', 'tcp_keep_alive_interval'], errors)
  const mark = String(options.routing_mark ?? '').trim()
  if (mark && (!/^(?:\d+|0x[\da-f]+)$/i.test(mark) || Number(mark) > 0xffffffff)) errors.routing_mark = '请填写 32 位无符号整数，支持十六进制'
  if (options.inet4_bind_address && !ipv4.safeParse(options.inet4_bind_address).success) errors.inet4_bind_address = '请填写 IPv4 地址或前缀'
  if (options.inet6_bind_address && !ipv6.safeParse(options.inet6_bind_address).success) errors.inet6_bind_address = '请填写 IPv6 地址或前缀'
  const resolver = options.domain_resolver
  if (isObject(resolver)) {
    if (!resolver.server) errors.domain_resolver = '请选择 DNS 服务器'
    for (const [key, error] of Object.entries(resolverErrors(resolver))) errors[`domain_resolver.${key}`] = error
  }
  return errors
}
