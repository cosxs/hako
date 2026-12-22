import { duration } from '@/lib/duration'
import type { Headers } from '@/sing-box/shared/dial'

// JSON keys stay in sing-box spelling. Nested groups edit one child object
// at a time, leaving keys that don't have a control untouched.
export type ClientOptions = Record<string, unknown>
export type OptionErrors = Record<string, string>

// Keep partial numbers editable. Empty controls remove only their own key.
export function changeOption(fields: ClientOptions, key: string, input: unknown, numeric = false) {
  const next = { ...fields }
  if (input === '' || (Array.isArray(input) && !input.length)) delete next[key]
  else if (numeric && typeof input === 'string' && /^\d+$/.test(input)) next[key] = Number(input)
  else next[key] = input
  return next
}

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

export function headerRows(headers?: Headers) {
  return Object.entries(headers ?? {}).flatMap(([name, raw]) =>
    (Array.isArray(raw) ? raw : [raw]).map(v => name + ': ' + v))
}

export function headerOptions(lines: string[]): Headers | undefined {
  const headers: Headers = Object.create(null)
  for (const line of lines) {
    if (!line.trim()) continue
    const colon = line.indexOf(':')
    const name = line.slice(0, colon).trim()
    if (colon < 1 || !name) throw new Error('请使用 Name: value 格式')
    const value = line.slice(colon + 1).trim()
    const old = headers[name]
    if (old == null) headers[name] = value
    else if (Array.isArray(old)) old.push(value)
    else headers[name] = [old, value]
  }
  return Object.keys(headers).length ? headers : undefined
}

export function byteSize(input: string) {
  const value = input.trim()
  return /^\d+$/.test(value) ? Number(value) : value || undefined
}

export function isObject(value: unknown): value is ClientOptions {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const HTTP2_KEYS = ['idle_timeout', 'keep_alive_period', 'stream_receive_window', 'connection_receive_window', 'max_concurrent_streams']
const QUIC_KEYS = ['initial_packet_size', 'disable_path_mtu_discovery']

export function transportKeys(version: string) {
  if (version === '1') return []
  return version === '3' ? [...HTTP2_KEYS, ...QUIC_KEYS] : HTTP2_KEYS
}

// Only normalize list rows owned by the TLS controls, never arbitrary nested JSON.
export function tlsOptions(options: ClientOptions) {
  const next = { ...options }
  for (const key of ['alpn', 'cipher_suites', 'curve_preferences', 'certificate_sha256', 'certificate_public_key_sha256']) {
    const value = next[key]
    if (!Array.isArray(value)) continue
    const items = value.map(v => typeof v === 'string' ? v.trim() : v).filter(v => v !== '')
    if (items.length) next[key] = items
    else delete next[key]
  }
  return Object.keys(next).length ? next : undefined
}

export function transportOptions(options: ClientOptions, version: string) {
  const result: ClientOptions = {}
  for (const key of transportKeys(version)) {
    const v = options[key]
    if (v == null || v === '') continue
    if (key === 'disable_path_mtu_discovery') result[key] = v === true
    else if (key === 'max_concurrent_streams' || key === 'initial_packet_size') result[key] = Number(v)
    else if (key.endsWith('_window')) result[key] = byteSize(String(v))
    else result[key] = String(v).trim()
  }
  return result
}

const size = /^\d+(?: *[kmgtpe]b?| *b)?$/i

export function validateDurations(options: ClientOptions, keys: string[], errors: OptionErrors) {
  for (const key of keys) {
    const value = options[key]
    if (value != null && value !== '' && !duration.test(String(value).trim())) errors[key] = '请填写带单位的时间，如 30s 或 5m'
  }
}

export function transportErrors(options: ClientOptions, version: string): OptionErrors {
  const errors: OptionErrors = {}
  if (version === '1') return errors
  validateDurations(options, ['idle_timeout', 'keep_alive_period'], errors)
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
  validateDurations(options, ['handshake_timeout', 'fragment_fallback_delay'], errors)
  if (options.min_version && options.max_version && Number(options.max_version) < Number(options.min_version)) {
    errors.max_version = '最高版本不能低于最低版本'
  }
  return errors
}
