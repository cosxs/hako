import { transportErrors, transportKeys, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import type { NodeField, NodeValues } from '@/lib/node-fields'
import { QUIC_NODES } from '@/lib/quic-nodes'

function hasHost(values: NodeValues) {
  return Array.isArray(values.headers) && values.headers.some((line) => /^\s*host\s*:/i.test(line))
}

// Keep automatic selection implicit in the saved profile. Resolve it here
// only to decide which transport controls and checks apply to the draft.
export function httpVersion(values: NodeValues) {
  const version = String(values.http_version || '0')
  if (version !== '0') return version
  return String(values.path ?? '').trim() || hasHost(values) ? '1' : '2'
}

function transportVersion(values: NodeValues) {
  if (values.type === 'http') return httpVersion(values)
  return QUIC_NODES.includes(String(values.type)) ? '3' : '1'
}

export const NODE_TRANSPORT_FIELDS: NodeField[] = transportKeys('3').map((key) => ({
  key, option: key, label: key, tab: 'quic',
  kind: key === 'disable_path_mtu_discovery' ? 'switch' : 'text',
  show: (values) => transportKeys(transportVersion(values)).includes(key),
}))

export function nodeTransportOptions(values: NodeValues): ClientOptions {
  return Object.fromEntries(transportKeys(transportVersion(values)).map((key) =>
    [key, key === 'disable_path_mtu_discovery' ? values[key] === '1' : values[key]]))
}

export function nodeTransportPatch(values: NodeValues, next: ClientOptions): NodeValues {
  return Object.fromEntries(transportKeys(transportVersion(values)).map((key) =>
    [key, typeof next[key] === 'boolean' ? (next[key] ? '1' : '') : String(next[key] ?? '')]))
}

export function nodeTransportErrors(values: NodeValues): OptionErrors {
  return transportErrors(nodeTransportOptions(values), transportVersion(values))
}

export function httpErrors(values: NodeValues, tlsEnabled: boolean): OptionErrors {
  const errors: OptionErrors = {}
  const version = httpVersion(values)
  const path = String(values.path ?? '').trim()
  if (path && hasHost(values)) errors.headers = 'Host 请求头和 path 不能同时设置'
  else if (version !== '1') {
    if (path) errors.path = 'path 仅支持 HTTP/1，请清空或选择自动版本'
    if (hasHost(values)) errors.headers = 'Host 请求头仅支持 HTTP/1，请移除或选择自动版本'
  }
  if (!tlsEnabled) {
    if (version === '3') errors.tls_fields = 'HTTP/3 必须启用 TLS'
    if (version === '2' && values.disable_version_fallback === '1')
      errors.tls_fields = 'HTTP/2 禁止回退时必须启用 TLS'
  }
  return errors
}
