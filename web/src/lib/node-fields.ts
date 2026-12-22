import {
  byteSize, headerError, headerOptions, headerRows, isObject, multiplexErrors,
  udpOverTcpErrors, type OptionErrors,
} from '@/lib/client-fields'
import { addItem, applyEdits, editItem, list, mergeDraft, text } from '@/lib/config'
import { dialErrors, dialValues } from '@/lib/dial'
import { durationField } from '@/lib/duration'
import { nestedFields, nodeInput, nodePatch, type NodeField, type NodeValues, type Tab } from '@/lib/node-draft'
import { httpErrors, httpVersion, NODE_TRANSPORT_FIELDS, nodeTransportErrors } from '@/lib/node-transport'
import { NODE_PROTOCOLS, label, type OutboundItem, type Profile } from '@/lib/policy'
import { hopping, QUIC_NODE_FIELDS, QUIC_NODES, quicNodeErrors, usesRealm } from '@/lib/quic-nodes'
import { QUIC_TLS_GROUPS, tlsErrors, tlsOptions } from '@/lib/tls'
import { V2RAY_FIELDS, V2RAY_NODES } from '@/lib/v2ray-transport'
import type { Headers } from '@/sing-box/shared/dial'
import type { Outbound } from '@/sing-box/config'

export { NODE_PROTOCOLS }

// These protocols always use TLS, independently of any transport settings.
const TLS_REQUIRED = [...QUIC_NODES, 'anytls', 'naive']
const MULTIPLEX_TYPES = ['shadowsocks', ...V2RAY_NODES]
const UOT_TYPES = ['socks', 'shadowsocks', 'naive']
const TLS_TYPES = [...V2RAY_NODES, ...TLS_REQUIRED, 'http']
export const VMESS_SECURITY = ['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-cfb']
const PASSWORD_REQUIRED = ['shadowsocks', 'trojan', 'anytls']

export const SS_METHODS = [
  '2022-blake3-aes-128-gcm',
  '2022-blake3-aes-256-gcm',
  '2022-blake3-chacha20-poly1305',
  'aes-128-gcm',
  'aes-192-gcm',
  'aes-256-gcm',
  'chacha20-ietf-poly1305',
  'xchacha20-ietf-poly1305',
  'none',
]

export const SS_PLUGINS: [string, string][] = [['', '未设置'], ['obfs-local', 'obfs-local'], ['v2ray-plugin', 'v2ray-plugin']]

// the tabs of each protocol
const PROTOCOL_TABS: Record<string, Tab[]> = {
  shadowsocks: ['general', 'multiplex', 'dial'],
  vmess: ['general', 'tls', 'transport', 'multiplex', 'dial'],
  vless: ['general', 'tls', 'transport', 'multiplex', 'dial'],
  trojan: ['general', 'tls', 'transport', 'multiplex', 'dial'],
  hysteria2: ['general', 'obfs', 'realm', 'tls', 'quic', 'dial'],
  tuic: ['general', 'tls', 'quic', 'dial'],
  anytls: ['general', 'tls', 'dial'],
  naive: ['general', 'dial'],
  snell: ['general', 'dial'],
  ssh: ['general', 'key', 'advanced', 'dial'],
  socks: ['general', 'dial'],
  http: ['general', 'tls', 'dial'],
}

export function nodeTabs(type: string, values: NodeValues): Tab[] {
  if (type === 'http') {
    const version = httpVersion(values)
    if (version !== '1') return ['general', 'tls', version === '3' ? 'quic' : 'http2', 'dial']
  }
  return PROTOCOL_TABS[type] ?? ['general', 'dial']
}

// the multiplex tab is off while UDP over TCP, which conflicts with it, is on
export function tabDisabled(tab: Tab, values: NodeValues) {
  return tab === 'multiplex' && uot(values)
}

function field(key: string, show: NodeField['show'], options: Partial<NodeField> = {}): NodeField {
  return { key, option: key, label: key, tab: 'general', kind: 'text', show, ...options }
}

const is = (...types: string[]) => (v: NodeValues) => types.includes(v.type)
// the server of a hysteria2 node reached through a realm has no address
const addressed = (v: NodeValues) => !usesRealm(v)
// UDP over TCP conflicts with multiplex, which is off while it is on
const uot = (v: NodeValues) => UOT_TYPES.includes(v.type) && v.udp_over_tcp.enabled === true
const multiplexOn = (v: NodeValues) => MULTIPLEX_TYPES.includes(v.type) && v.multiplex.enabled === true && !uot(v)
const always = () => true

const uint = (value: string) => /^\d+$/.test(value)
const host = (value: string) => /^[^\s/]+$/.test(value)
const size = (value: string) => /^[0-9]+( ?[KMGT]?B)?$/.test(value)
const header = (line: string) => !headerError([line])
const port = (value: string) => uint(value) && Number(value) >= 1 && Number(value) <= 65535

const count = (value: string) => uint(value) && Number.isSafeInteger(Number(value))
const idleSeconds = (value: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number(value) < 2 ** 63 / 1e9
export const NETWORK_CHOICES: [string, string][] = [
  ['', 'TCP 和 UDP'],
  ['tcp', '仅 TCP'],
  ['udp', '仅 UDP'],
]

export const NODE_FIELDS: NodeField[] = [
  field('tag', always, { required: true }),
  field('type', always, { kind: 'select', initial: 'shadowsocks' }),
  field('server', addressed, { required: true, check: host }),
  field('server_port', (v) => addressed(v) && !hopping(v), { required: (v) => v.type !== 'ssh', check: port }),
  field('network', is('shadowsocks', ...V2RAY_NODES, ...QUIC_NODES, 'snell', 'socks'), { kind: 'select' }),
  field('username', is('naive', 'socks', 'http')),
  field('password', (v) => v.type === 'socks' ? v.version === '5' : !['vmess', 'vless', 'snell'].includes(v.type),
    { kind: 'password', required: (v) => PASSWORD_REQUIRED.includes(v.type) }),

  field('user', is('ssh'), { initial: 'root' }),
  field('private_key', is('ssh'), { tab: 'key', kind: 'textarea' }),
  field('private_key_path', is('ssh'), { tab: 'key' }),
  field('private_key_passphrase', is('ssh'), { tab: 'key', kind: 'password' }),
  field('client_version', is('ssh'), { tab: 'advanced' }),
  ...['host_key', 'host_key_algorithms', 'cipher', 'mac', 'kex_algorithm'].map((key) =>
    field(key, is('ssh'), { tab: 'advanced', kind: 'list' })),

  field('socks_version', is('socks'), { option: 'version', kind: 'select', choices: [['4', '4'], ['4a', '4a'], ['5', '5']], initial: '5' }),
  field('http_version', is('http'), { option: 'version', kind: 'select', choices: [['0', '自动'], ['1', '1'], ['2', '2'], ['3', '3']], initial: '0' }),
  field('disable_version_fallback', is('http'), { kind: 'switch' }),
  field('path', is('http')),
  field('headers', is('http'), { kind: 'list', check: header }),
  ...NODE_TRANSPORT_FIELDS,

  field('packet_encoding', is('vmess', 'vless'), { kind: 'select', check: (value) => ['packetaddr', 'xudp', 'disabled'].includes(value) }),
  field('reuse', is('snell'), { kind: 'switch' }),
  field('snell_version', is('snell'), { option: 'version', kind: 'select', choices: [['4', '4'], ['6', '6']], initial: '4', required: true }),
  field('uuid', is('vmess', 'vless', 'tuic'), { required: true }),
  field('method', is('shadowsocks'), { kind: 'select', initial: '2022-blake3-aes-128-gcm', required: true }),
  field('security', is('vmess'), { kind: 'select', check: (value) => VMESS_SECURITY.includes(value), initial: 'auto', required: true }),
  field('alter_id', is('vmess'), { check: count, initial: '0' }),
  field('global_padding', is('vmess'), { kind: 'switch' }),
  field('authenticated_length', is('vmess'), { kind: 'switch' }),
  field('flow', is('vless'), { kind: 'select', choices: [['', '无'], ['xtls-rprx-vision', 'xtls-rprx-vision']] }),
  field('psk', is('snell'), { kind: 'password', required: true }),
  field('userkey', is('snell'), { kind: 'password' }),
  field('plugin', is('shadowsocks'), { kind: 'select' }),
  field('plugin_opts', (v) => v.type === 'shadowsocks' && !!v.plugin),
  field('client_metadata', is('anytls')),
  ...QUIC_NODE_FIELDS,
  field('insecure_concurrency', is('naive'), { check: count, initial: '0' }),
  field('naive_stream_receive_window', is('naive'), { option: 'stream_receive_window', check: size }),
  field('idle_session_check_interval', is('anytls'), { check: idleSeconds, initial: '30', duration: 's', unit: '秒' }),
  field('idle_session_timeout', is('anytls'), { check: idleSeconds, initial: '30', duration: 's', unit: '秒' }),
  field('min_idle_session', is('anytls'), { check: count, initial: '0' }),
  field('extra_headers', is('naive'), { kind: 'list', check: header }),
  field('obfs_mode', (v) => v.type === 'snell' && v.version === '4', { kind: 'select', choices: [['none', 'none'], ['http', 'http'], ['tls', 'tls']], initial: 'none' }),
  field('obfs_host', (v) => v.type === 'snell' && v.version === '4' && ['http', 'tls'].includes(text(v.obfs_mode)), { check: host }),
  field('mode', (v) => v.type === 'snell' && v.version === '6', { kind: 'select', choices: [['default', 'default'], ['unshaped', 'unshaped'], ['unsafe-raw', 'unsafe-raw']], initial: 'default' }),
  ...V2RAY_FIELDS,
  field('quic', is('naive'), { kind: 'switch' }),
  field('quic_congestion_control', (v) => v.type === 'naive' && v.quic === true, { kind: 'select', choices: [['cubic', 'cubic'], ['bbr', 'bbr'], ['bbr2', 'bbr2'], ['reno', 'reno']], initial: 'cubic' }),
  field('quic_session_receive_window', (v) => v.type === 'naive' && v.quic === true, { check: size }),
]

// Derive HTTP requirements without overwriting the user's optional TLS toggle.
export function tlsRequired(values: NodeValues) {
  if (values.type !== 'http') return TLS_REQUIRED.includes(values.type)
  const version = httpVersion(values)
  return version === '3' || (version === '2' && values.disable_version_fallback === true)
}

export function nodeTlsGroups(values: NodeValues) {
  const quic = QUIC_NODES.includes(values.type) || (values.type === 'http' && httpVersion(values) === '3')
  return quic ? QUIC_TLS_GROUPS : undefined
}

export function fieldTab(field: NodeField, values: NodeValues): Tab {
  if (field.tab === 'quic' && values.type === 'http' && httpVersion(values) === '2') return 'http2'
  return field.tab
}

// Form controls keep a few textual drafts (durations, PEM blocks and header
// rows). TLS, UDP over TCP, multiplex and the other option groups stay native.
export function nodeValues(item: OutboundItem | null, type = item?.value.type ?? 'shadowsocks'): NodeValues {
  const v = item?.value
  const uot = v?.udp_over_tcp
  const tls = { ...v?.tls }
  if (TLS_REQUIRED.includes(type)) tls.enabled = true
  const draft: NodeValues = {
    type,
    tag: item ? label(item) : '',
    server: v?.server ?? '',
    server_port: text(v?.server_port) || (type === 'ssh' ? '22' : ''),
    dial: dialValues(v),
    tls,
    udp_over_tcp: isObject(uot) ? { version: 2, ...uot } : { enabled: uot === true, version: 2 },
    multiplex: { protocol: 'h2mux', ...v?.multiplex },
    transport: {},
    obfs: {},
    realm: {},
    port_hopping: list(v?.server_ports).length > 0,
  }
  for (const field of NODE_FIELDS) {
    const key = field.option
    if (!key || (!field.parent && ['type', 'tag', 'server', 'server_port'].includes(key))) continue
    // Different protocols share version. Host is an array in HTTP and a
    // single value in HTTPUpgrade, both rendered from transport.host.
    if (key === 'version' && !field.show(draft)) continue
    if (field.parent === 'transport' && key === 'host' && !field.show(draft)) continue
    if (!v) {
      if (field.initial != null) Object.assign(draft, nodePatch(draft, field, field.initial))
      continue
    }
    const raw = nestedFields(v, field.parent)[key]
    let input: unknown = raw
    if (key === 'headers' || key === 'extra_headers') input = headerRows(isObject(raw) ? raw as Headers : undefined)
    else if (key === 'network' && Array.isArray(raw)) input = raw.length === 1 ? raw[0] : ''
    else if (key === 'private_key') input = Array.isArray(raw) ? raw.join('\n') : text(raw)
    else if (field.kind === 'list') input = list(raw)
    else if (field.kind === 'switch') input = raw === true
    else if (field.duration) input = durationField(text(raw), field.duration) || text(raw) || field.initial
    else input = text(raw) || field.initial
    if (input != null) Object.assign(draft, nodePatch(draft, field, input))
  }
  if (type === 'ssh') draft.private_key ??= ''
  if (item && type === 'snell' && !['4', '6'].includes(text(v?.version))) draft.version = ''
  if (type === 'vmess' && !VMESS_SECURITY.includes(text(draft.security))) draft.security = ''
  if (type === 'vless' && v?.packet_encoding === '') draft.packet_encoding = 'disabled'
  if (type === 'hysteria2') {
    if (!draft.obfs.type && draft.obfs.password) draft.obfs.type = 'salamander'
    if (draft.realm.ip_version === '0') draft.realm.ip_version = ''
  }
  return draft
}

export function switchProtocol(previous: NodeValues, type: string, port: string) {
  const next = nodeValues(null, type)
  return { ...next, tag: previous.tag, server: previous.server, dial: previous.dial, server_port: port || next.server_port }
}

export function nodeTlsErrors(draft: NodeValues): OptionErrors {
  if (!tlsRequired(draft) && !draft.tls.enabled) return {}
  return tlsErrors(draft.tls, nodeTlsGroups(draft))
}

const integerFields = new Set([
  'server_port', 'alter_id', 'min_idle_session', 'insecure_concurrency', 'up_mbps', 'down_mbps',
  'obfs_min_packet_size', 'obfs_max_packet_size', 'realm_ip_version', 'initial_packet_size',
  'max_concurrent_streams', 'transport_max_early_data', 'http_version', 'snell_version',
])

function nativeField(draft: NodeValues, field: NodeField) {
  const input = nodeInput(draft, field)
  if (typeof input === 'boolean') return input || undefined
  if (Array.isArray(input)) {
    if (field.option === 'headers' || field.option === 'extra_headers') return headerOptions(input)
    const rows = input.map(v => v.trim()).filter(Boolean)
    return rows.length ? rows : undefined
  }
  if (field.kind === 'password') return input || undefined
  if (field.key === 'private_key') return input ? input.split('\n') : undefined
  const value = input.trim()
  if (!value || (field.key === 'http_version' && value === '0')) return undefined
  if (field.key === 'packet_encoding' && draft.type === 'vless' && value === 'disabled') return ''
  if (field.duration) return value + field.duration
  if (integerFields.has(field.key)) return Number(value)
  if (field.option.endsWith('_receive_window')) return byteSize(value)
  return value
}

export function nodeOptions(draft: NodeValues): Outbound {
  const options: Outbound = { ...draft.dial, type: draft.type, tag: draft.tag.trim() }
  for (const field of NODE_FIELDS) {
    if (!field.option || !field.show(draft) || field.disabled?.(draft)) continue
    const value = nativeField(draft, field)
    if (value !== undefined) Object.assign(options, nodePatch(options, field, value))
  }
  if (TLS_TYPES.includes(draft.type) && (tlsRequired(draft) || draft.tls.enabled)) {
    options.tls = { ...tlsOptions(draft.tls), enabled: true }
  }
  if (uot(draft)) options.udp_over_tcp = { enabled: true, version: Number(draft.udp_over_tcp.version ?? 2) }
  if (multiplexOn(draft)) {
    const mux = { ...draft.multiplex }
    if (!isObject(mux.brutal) || !mux.brutal.enabled) delete mux.brutal
    options.multiplex = mux
  }
  return options
}

// Copies use the complete original, including fields without controls. A
// protocol switch deliberately drops properties owned by the old protocol.
export function saveNode(profile: Profile, item: OutboundItem | null, copy: boolean, draft: NodeValues) {
  const next = nodeOptions(draft)
  if (!item) return applyEdits(profile, addItem('outbound', next))
  const old = nodeOptions(nodeValues(item))
  return applyEdits(profile, copy
    ? addItem('outbound', mergeDraft(item.value, old, next))
    : editItem(item, old, next))
}

export function nodeErrors(draft: NodeValues, taken: string[], subscribed?: ReadonlySet<string>): OptionErrors {
  const errors: OptionErrors = {}
  const { type, tag, version } = draft
  for (const field of NODE_FIELDS) {
    if (!field.show(draft) || field.disabled?.(draft)) continue
    const input = nodeInput(draft, field)
    if (typeof input === 'boolean') continue
    const required = typeof field.required === 'function' ? field.required(draft) : field.required
    const raw = Array.isArray(input) ? input : [input]
    const rows = field.kind === 'password' ? raw : raw.map(s => s.trim()).filter(Boolean)
    if (required && !rows.some(Boolean)) errors[field.key] = '请填写此字段'
    else if (field.check && !rows.every(field.check)) errors[field.key] = '请填写有效值'
  }
  if (!tag.trim()) errors.tag = '请填写节点标签'
  else if (tag.trim() === 'GLOBAL') errors.tag = 'GLOBAL 是保留标签'
  else if (taken.includes(tag.trim())) errors.tag = '该标签已被节点或策略组使用'
  else if (subscribed?.has(tag.trim())) errors.tag = '该标签已被订阅节点使用，请更换标签'
  if (type === 'vmess' && !['', 'packetaddr', 'xudp'].includes(text(draft.packet_encoding))) errors.packet_encoding = '请选择有效值'
  if (type === 'socks' && !['4', '4a', '5'].includes(text(version))) errors.socks_version = '请选择有效版本'
  if (type === 'http' && !['0', '1', '2', '3'].includes(text(version))) errors.http_version = '请选择有效版本'
  if (type === 'snell') {
    if (!['4', '6'].includes(text(version))) errors.snell_version = '请选择有效版本'
    const bytes = new TextEncoder().encode(text(draft.psk)).length
    if (!bytes) errors.psk = '请填写预共享密钥'
    else if (version === '6' && (bytes < 12 || bytes > 255)) errors.psk = 'Snell v6 的 psk 必须为 12 到 255 字节'
    if (version === '4' && !['none', 'http', 'tls'].includes(text(draft.obfs_mode))) errors.obfs_mode = '请选择有效值'
    if (version === '6' && !['default', 'unshaped', 'unsafe-raw'].includes(text(draft.mode))) errors.mode = '请选择有效值'
  }
  if (type === 'naive' && draft.quic && !['cubic', 'bbr', 'bbr2', 'reno'].includes(text(draft.quic_congestion_control)))
    errors.quic_congestion_control = '请选择有效值'
  if (TLS_TYPES.includes(type) && Object.keys(nodeTlsErrors(draft)).length) errors.tls = '请检查 TLS 字段'
  if (Object.keys(dialErrors(draft.dial)).length) errors.dial = '请检查拨号字段'
  if (uot(draft) && Object.keys(udpOverTcpErrors(draft.udp_over_tcp)).length) errors.udp_over_tcp = '请检查 UDP over TCP'
  if (multiplexOn(draft) && Object.keys(multiplexErrors(draft.multiplex)).length) errors.multiplex = '请检查多路复用'
  if (type === 'http') Object.assign(errors, httpErrors(draft))
  if (QUIC_NODES.includes(type)) Object.assign(errors, quicNodeErrors(draft))
  if (type === 'http' || QUIC_NODES.includes(type)) Object.assign(errors, nodeTransportErrors(draft))
  return errors
}
