import { headerError } from '@/lib/client-fields'
import { duration } from '@/lib/duration'
import { text } from '@/lib/config'
import { NODE_PROTOCOLS } from '@/lib/policy'
import { QUIC_TLS_GROUPS } from '@/lib/tls'
import type { NodeField, NodeValues, Tab } from '@/pages/policy/nodes/draft'
import { hopping, QUIC_NODE_FIELDS, QUIC_NODES, usesRealm } from '@/pages/policy/nodes/quic'
import { httpVersion, NODE_TRANSPORT_FIELDS } from '@/pages/policy/nodes/transport'
import { V2RAY_FIELDS, V2RAY_NODES } from '@/pages/policy/nodes/v2ray'

// These protocols always use TLS, independently of any transport settings.
export const TLS_REQUIRED = [...QUIC_NODES, 'anytls', 'naive']
const MULTIPLEX_TYPES = ['shadowsocks', ...V2RAY_NODES]
const UOT_TYPES = ['socks', 'shadowsocks', 'naive']
export const TLS_TYPES = [...V2RAY_NODES, ...TLS_REQUIRED, 'http']
export const VMESS_SECURITY = ['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-cfb']
const PASSWORD_REQUIRED = ['trojan', 'anytls']

const SS_METHODS = [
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

const SS_PLUGINS: [string, string][] = [['', '未设置'], ['obfs-local', 'obfs-local'], ['v2ray-plugin', 'v2ray-plugin']]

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
  return { key, option: key, label: options.option ?? key, tab: 'general', kind: 'text', show, ...options }
}

const is = (...types: string[]) => (v: NodeValues) => types.includes(v.type)
// the server of a hysteria2 node reached through a realm has no address
const addressed = (v: NodeValues) => !usesRealm(v)
// UDP over TCP conflicts with multiplex, which is off while it is on
export const uot = (v: NodeValues) => UOT_TYPES.includes(v.type) && v.udp_over_tcp.enabled === true
export const multiplexOn = (v: NodeValues) => MULTIPLEX_TYPES.includes(v.type) && v.multiplex.enabled === true && !uot(v)
const always = () => true

const uint = (value: string) => /^\d+$/.test(value)
const host = (value: string) => /^[^\s/]+$/.test(value)
const size = (value: string) => /^[0-9]+( ?[KMGT]?B)?$/.test(value)
const header = (line: string) => !headerError([line])
const port = (value: string) => uint(value) && Number(value) >= 1 && Number(value) <= 65535

const count = (value: string) => uint(value) && Number.isSafeInteger(Number(value))
const idleSeconds = (value: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number(value) < 2 ** 63 / 1e9
const NETWORK_CHOICES: [string, string][] = [
  ['', 'TCP 和 UDP'],
  ['tcp', '仅 TCP'],
  ['udp', '仅 UDP'],
]

function choices(keys: string[]): [string, string][] {
  return keys.map(key => [key, key])
}

export const NODE_FIELDS: NodeField[] = [
  field('tag', always, { required: true }),
  field('type', always, { kind: 'select', choices: choices(Object.keys(NODE_PROTOCOLS)), initial: 'shadowsocks' }),
  field('server', addressed, { required: true, check: host }),
  field('server_port', (v) => addressed(v) && !hopping(v), { required: (v) => v.type !== 'ssh', check: port }),
  field('network', is('shadowsocks', ...V2RAY_NODES, ...QUIC_NODES, 'snell', 'socks'), { kind: 'select', choices: NETWORK_CHOICES }),
  field('username', is('naive', 'socks', 'http')),
  field('password', (v) => v.type === 'socks' ? v.version === '5' : !['vmess', 'vless', 'snell'].includes(v.type),
    { kind: 'password', required: (v) => v.type === 'shadowsocks' ? v.method !== 'none' : PASSWORD_REQUIRED.includes(v.type) }),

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
  field('method', is('shadowsocks'), { kind: 'select', choices: choices(SS_METHODS), initial: '2022-blake3-aes-128-gcm', required: true }),
  field('security', is('vmess'), { kind: 'select', choices: choices(VMESS_SECURITY), check: (value) => VMESS_SECURITY.includes(value), initial: 'auto', required: true }),
  field('alter_id', is('vmess'), { check: count, initial: '0' }),
  field('global_padding', is('vmess'), { kind: 'switch' }),
  field('authenticated_length', is('vmess'), { kind: 'switch' }),
  field('flow', is('vless'), { kind: 'select', choices: [['', '无'], ['xtls-rprx-vision', 'xtls-rprx-vision']] }),
  field('psk', is('snell'), { kind: 'password', required: true }),
  field('userkey', is('snell'), { kind: 'password' }),
  field('plugin', is('shadowsocks'), { kind: 'select', choices: SS_PLUGINS }),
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
  field('naive_connection_receive_window', is('naive'), { option: 'connection_receive_window', check: size }),
  field('naive_rotation', is('naive'), { option: 'connection_rotation_interval', check: v => duration.test(v) }),
]

export const fieldsByKey = Object.fromEntries(NODE_FIELDS.map(field => [field.key, field]))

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
