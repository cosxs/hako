import { z } from 'zod'

import { dialErrors, headerError, isObject, multiplexErrors, optionsText, parseOptions, tlsErrors, udpOverTcpErrors, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import { httpErrors, httpVersion, NODE_TRANSPORT_FIELDS, nodeTransportErrors } from '@/lib/node-transport'
import { durationField, list } from '@/lib/outbounds'
import { NODE_PROTOCOLS } from '@/lib/policy'
import { hopping, initQuicNode, QUIC_NODE_FIELDS, QUIC_NODES, quicNodeErrors, usesRealm } from '@/lib/quic-nodes'
import { flag, type ConfigSection } from '@/lib/config'
import { V2RAY_FIELDS, V2RAY_NODES } from '@/lib/v2ray-transport'

// One form for all protocols. Switches use UCI's '1' or '', lists are
// string arrays, and the TLS and dial editors own complete JSON objects.
export type NodeValues = Record<string, string | string[]>

export { NODE_PROTOCOLS }

// The mandatory TLS protocols store their options without an enable switch.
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

export const TABS = {
  general: '基本',
  obfs: '混淆',
  realm: 'Realm',
  tls: 'TLS',
  transport: '传输层',
  multiplex: '多路复用',
  http2: 'HTTP/2',
  quic: 'QUIC',
  key: '私钥',
  advanced: '高级',
  dial: '拨号字段',
} as const

export type Tab = keyof typeof TABS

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

export function nodeTabs(type: string, values: NodeValues = {}): Tab[] {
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

export type NodeField = {
  key: string
  option: string
  label: string
  tab: Tab
  kind: 'text' | 'password' | 'select' | 'switch' | 'list' | 'textarea'
  show: (values: NodeValues) => boolean
  choices?: [string, string][]
  unit?: string
  duration?: 's' | 'm'
  required?: boolean | ((values: NodeValues) => boolean)
  check?: (value: string) => boolean
  initial?: string
  disabled?: (values: NodeValues) => boolean
}

function field(key: string, show: NodeField['show'], options: Partial<NodeField> = {}): NodeField {
  return { key, option: key, label: key, tab: 'general', kind: 'text', show, ...options }
}

const str = (v: NodeValues, key: string) => (typeof v[key] === 'string' ? (v[key] as string) : '')
const is = (...types: string[]) => (v: NodeValues) => types.includes(str(v, 'type'))
const on = (v: NodeValues, key: string) => str(v, key) === '1'
// the server of a hysteria2 node reached through a realm has no address
const addressed = (v: NodeValues) => !usesRealm(v)
// UDP over TCP conflicts with multiplex, which is off while it is on
const uot = (v: NodeValues) => UOT_TYPES.includes(str(v, 'type')) && on(v, 'udp_over_tcp')
const multiplexOn = (v: NodeValues) => MULTIPLEX_TYPES.includes(str(v, 'type')) && on(v, 'multiplex_enabled') && !uot(v)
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
  field('udp_over_tcp', is(...UOT_TYPES), { kind: 'switch' }),
  field('udp_over_tcp_version', uot, { initial: '2' }),
  field('username', is('naive', 'socks', 'http')),
  field('password', (v) => v.type === 'socks' ? v.socks_version === '5' : !['vmess', 'vless', 'snell'].includes(str(v, 'type')),
    { kind: 'password', required: (v) => PASSWORD_REQUIRED.includes(str(v, 'type')) }),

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
  field('tls_fields', is(...TLS_TYPES), { tab: 'tls' }),
  field('dial_fields', always, { tab: 'dial' }),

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
  field('obfs_mode', (v) => v.type === 'snell' && v.snell_version === '4', { kind: 'select', choices: [['none', 'none'], ['http', 'http'], ['tls', 'tls']], initial: 'none' }),
  field('obfs_host', (v) => v.type === 'snell' && v.snell_version === '4' && ['http', 'tls'].includes(str(v, 'obfs_mode')), { check: host }),
  field('mode', (v) => v.type === 'snell' && v.snell_version === '6', { kind: 'select', choices: [['default', 'default'], ['unshaped', 'unshaped'], ['unsafe-raw', 'unsafe-raw']], initial: 'default' }),
  ...V2RAY_FIELDS,
  field('multiplex_enabled', (v) => MULTIPLEX_TYPES.includes(str(v, 'type')) && !uot(v), { tab: 'multiplex', kind: 'switch' }),
  field('multiplex_protocol', multiplexOn, { tab: 'multiplex', kind: 'select' }),
  field('multiplex_max_connections', (v) => multiplexOn(v) && str(v, 'multiplex_streams_kind') !== 'max', { tab: 'multiplex', check: uint }),
  field('multiplex_padding', multiplexOn, { tab: 'multiplex', kind: 'switch' }),
  field('multiplex_brutal_enabled', multiplexOn, { tab: 'multiplex', kind: 'switch' }),
  field('multiplex_brutal_up_mbps', (v) => multiplexOn(v) && on(v, 'multiplex_brutal_enabled'), { tab: 'multiplex', check: uint, required: true, unit: 'Mbps' }),
  field('multiplex_brutal_down_mbps', (v) => multiplexOn(v) && on(v, 'multiplex_brutal_enabled'), { tab: 'multiplex', check: uint, required: true, unit: 'Mbps' }),
  field('quic', is('naive'), { kind: 'switch' }),
  field('quic_congestion_control', (v) => v.type === 'naive' && on(v, 'quic'), { kind: 'select', choices: [['cubic', 'cubic'], ['bbr', 'bbr'], ['bbr2', 'bbr2'], ['reno', 'reno']], initial: 'cubic' }),
  field('quic_session_receive_window', (v) => v.type === 'naive' && on(v, 'quic'), { check: size }),
]

// a protocol that always uses TLS shows it on
export function tlsRequired(type: string) {
  return TLS_REQUIRED.includes(type)
}

export function fieldTab(field: NodeField, values: NodeValues): Tab {
  if (field.tab === 'quic' && values.type === 'http' && httpVersion(values) === '2') return 'http2'
  if (field.tab === 'tls' && values.type === 'naive') return 'general'
  return field.tab
}

// Old scalar options are migrated to the shared TLS object on save.
const TLS_SCALARS = ['tls_enabled', 'tls_server_name', 'tls_insecure', 'tls_utls_fingerprint',
  'tls_reality_enabled', 'tls_reality_public_key', 'tls_reality_short_id']

export function nodeValues(section: ConfigSection | null, type = String(section?.type || 'shadowsocks')): NodeValues {
  const values: NodeValues = {}
  for (const field of NODE_FIELDS) {
    const value = field.option ? section?.[field.option] : undefined
    const text = Array.isArray(value) ? value.join(field.key === 'private_key' ? '\n' : ' ') : value ?? ''
    if (field.kind === 'list') values[field.key] = list(value)
    else if (field.kind === 'switch') values[field.key] = flag(value) ? '1' : ''
    else if (field.key === 'transport_upgrade_host') values[field.key] = list(value)[0] ?? ''
    else if (field.duration) values[field.key] = durationField(text, field.duration) || text || field.initial || ''
    else values[field.key] = text || field.initial || ''
  }
  values.type = type
  if (type === 'ssh') values.server_port ||= '22'
  if (section && type === 'snell' && !['4', '6'].includes(String(section.version))) values.snell_version = ''
  if (type === 'vmess' && !VMESS_SECURITY.includes(str(values, 'security'))) values.security = ''
  if (type === 'vless' && section?.packet_encoding === '') values.packet_encoding = 'disabled'
  if (QUIC_NODES.includes(type)) initQuicNode(values)
  if (TLS_TYPES.includes(type)) loadNodeTls(values, section)
  const max = typeof section?.multiplex_max_streams === 'string' ? section.multiplex_max_streams : ''
  values.multiplex_streams_kind = max ? 'max' : 'min'
  values.multiplex_streams = max || (typeof section?.multiplex_min_streams === 'string' ? section.multiplex_min_streams : '')
  return values
}

export function switchProtocol(values: NodeValues): NodeValues {
  const fresh = nodeValues(null, str(values, 'type'))
  for (const key of ['tag', 'server', 'dial_fields']) fresh[key] = values[key]
  if (values.server_port) fresh.server_port = values.server_port
  return fresh
}

export function udpOverTcpValues(values: NodeValues): ClientOptions {
  return { enabled: on(values, 'udp_over_tcp'), version: str(values, 'udp_over_tcp_version') || '2' }
}

// Retain partially typed values until the form has validated them.
export function multiplexValues(values: NodeValues): ClientOptions {
  const number = (key: string) => {
    const input = str(values, key)
    return uint(input) ? Number(input) : input || undefined
  }
  const max = values.multiplex_streams_kind === 'max'
  return {
    enabled: on(values, 'multiplex_enabled'),
    protocol: str(values, 'multiplex_protocol') || 'h2mux',
    max_connections: max ? undefined : number('multiplex_max_connections'),
    min_streams: max ? undefined : number('multiplex_streams'),
    max_streams: max ? number('multiplex_streams') : undefined,
    padding: on(values, 'multiplex_padding'),
    brutal: {
      enabled: on(values, 'multiplex_brutal_enabled'),
      up_mbps: number('multiplex_brutal_up_mbps'),
      down_mbps: number('multiplex_brutal_down_mbps'),
    },
  }
}

export function multiplexPatch(value: ClientOptions): NodeValues {
  const brutal = isObject(value.brutal) ? value.brutal : {}
  const max = value.max_streams != null && !value.min_streams && !value.max_connections
  return {
    multiplex_enabled: value.enabled ? '1' : '',
    multiplex_protocol: String(value.protocol || 'h2mux'),
    multiplex_max_connections: max ? '' : String(value.max_connections ?? ''),
    multiplex_streams_kind: max ? 'max' : 'min',
    multiplex_streams: String((max ? value.max_streams : value.min_streams) ?? ''),
    multiplex_padding: value.padding ? '1' : '',
    multiplex_brutal_enabled: brutal.enabled ? '1' : '',
    multiplex_brutal_up_mbps: String(brutal.up_mbps ?? ''),
    multiplex_brutal_down_mbps: String(brutal.down_mbps ?? ''),
  }
}

// Match generate.uc: tls_fields takes precedence over legacy scalar options.
// The shared form keeps the complete object, including keys without controls.
function loadNodeTls(values: NodeValues, section: ConfigSection | null) {
  const saved = parseOptions(str(values, 'tls_fields'))
  if (!saved) return
  const tls: ClientOptions = { enabled: flag(section?.tls_enabled) }
  if (section?.tls_server_name) tls.server_name = section.tls_server_name
  if (flag(section?.tls_insecure)) tls.insecure = true
  const reality = flag(section?.tls_reality_enabled)
  if (section?.tls_utls_fingerprint || reality)
    tls.utls = { enabled: true, fingerprint: section?.tls_utls_fingerprint || 'chrome' }
  if (reality) tls.reality = {
    enabled: true,
    public_key: section?.tls_reality_public_key || undefined,
    short_id: section?.tls_reality_short_id || undefined,
  }
  values.tls_fields = JSON.stringify({ ...tls, ...saved })
}

export function nodeTlsOptions(values: NodeValues) {
  const tls = parseOptions(str(values, 'tls_fields'))
  if (tls && values.type === 'naive') {
    return { enabled: true, server_name: tls.server_name, certificate: tls.certificate,
      certificate_path: tls.certificate_path, ech: tls.ech }
  }
  if (tls && tlsRequired(str(values, 'type'))) tls.enabled = true
  return tls
}

export function nodeTlsErrors(tls: ClientOptions): OptionErrors {
  if (!tls.enabled) return {}
  const errors = tlsErrors(tls)
  if (isObject(tls.reality) && tls.reality.enabled && !String(tls.reality.public_key ?? '').trim())
    errors['reality.public_key'] = '请填写 Reality 公钥'
  return errors
}

// Start with cleared UCI options. Only active fields may populate them,
// including fields that share a key (version, transport_host, receive windows).
export function nodeOptions(values: NodeValues): Record<string, string | string[]> {
  const type = str(values, 'type')
  const options: NodeValues = {}
  for (const key of TLS_SCALARS) options[key] = ''
  for (const field of NODE_FIELDS) if (field.option) options[field.option] = ''

  for (const field of NODE_FIELDS) {
    if (!field.option || !field.show(values) || field.disabled?.(values)) continue
    const value = values[field.key]
    if (Array.isArray(value)) options[field.option] = value.map((item) => item.trim()).filter(Boolean)
    else if (field.kind === 'password' || field.kind === 'textarea') options[field.option] = value
    else {
      const text = value.trim()
      options[field.option] = field.duration && text ? `${text}${field.duration}` : text
    }
  }

  if (type === 'http' && values.http_version === '0') options.version = ''
  const streams = str(values, 'multiplex_streams').trim()
  const multiplex = multiplexOn(values)
  options.multiplex_min_streams = multiplex && values.multiplex_streams_kind !== 'max' ? streams : ''
  options.multiplex_max_streams = multiplex && values.multiplex_streams_kind === 'max' ? streams : ''

  if (TLS_TYPES.includes(type)) {
    const tls = nodeTlsOptions(values)
    if (!tls) throw new Error('TLS 配置格式错误')
    options.tls_enabled = tls.enabled && !tlsRequired(type) ? '1' : ''
    delete tls.enabled
    options.tls_fields = optionsText(tls)
  }
  const dial = parseOptions(str(values, 'dial_fields'))
  if (!dial) throw new Error('拨号字段格式错误')
  options.dial_fields = optionsText(dial)
  return options
}

export function nodeSchema(values: NodeValues, taken: string[], subscribed?: ReadonlySet<string>) {
  const shape: Record<string, z.ZodType> = {}
  const type = str(values, 'type')
  for (const field of NODE_FIELDS) {
    if (!field.show(values) || field.disabled?.(values)) continue
    const required = typeof field.required === 'function' ? field.required(values) : !!field.required
    const check = field.check
    if (field.kind === 'list') {
      shape[field.key] = z.array(z.string())
        .refine((items) => !required || items.some((item) => item.trim()))
        .refine((items) => !check || items.every((item) => !item.trim() || check(item.trim())))
    } else {
      const text = field.kind === 'password' || field.kind === 'textarea' ? z.string() : z.string().trim()
      shape[field.key] = text.refine((value) => !required || value !== '')
        .refine((value) => !check || value === '' || check(value))
    }
  }
  shape.tag = z.string().trim().min(1, '请填写节点标签')
    .refine((value) => value !== 'GLOBAL', 'GLOBAL 是保留标签')
    .refine((value) => !taken.includes(value), '该标签已被节点或策略组使用')
    .refine((value) => !subscribed?.has(value), '该标签已被订阅节点使用，请更换标签')
  if (type === 'vmess') shape.packet_encoding = z.enum(['', 'packetaddr', 'xudp'])
  if (type === 'socks') shape.socks_version = z.enum(['4', '4a', '5'])
  if (type === 'http') shape.http_version = z.enum(['0', '1', '2', '3'])
  if (type === 'snell') {
    shape.snell_version = z.enum(['4', '6'])
    shape.psk = z.string().min(1, '请填写预共享密钥').refine((psk) => {
      const bytes = new TextEncoder().encode(psk).length
      return values.snell_version !== '6' || (bytes >= 12 && bytes <= 255)
    }, 'Snell v6 的 psk 必须为 12 到 255 字节')
    if (values.snell_version === '4') shape.obfs_mode = z.enum(['none', 'http', 'tls'])
    if (values.snell_version === '6') shape.mode = z.enum(['default', 'unshaped', 'unsafe-raw'])
  }
  if (type === 'naive' && on(values, 'quic'))
    shape.quic_congestion_control = z.enum(['cubic', 'bbr', 'bbr2', 'reno'])
  const tls = TLS_TYPES.includes(type) ? nodeTlsOptions(values) : undefined
  if (tls !== undefined)
    shape.tls_fields = z.string().refine(() => !!tls && !Object.keys(nodeTlsErrors(tls)).length)
  const dial = parseOptions(str(values, 'dial_fields'))
  shape.dial_fields = z.string().refine(() => !!dial && !Object.keys(dialErrors(dial)).length)
  if (UOT_TYPES.includes(type))
    shape.udp_over_tcp = z.string().refine(() => !Object.keys(udpOverTcpErrors(udpOverTcpValues(values))).length)
  if (multiplexOn(values))
    shape.multiplex_enabled = z.string().refine(() => !Object.keys(multiplexErrors(multiplexValues(values))).length)
  return z.object(shape).superRefine((_, context) => {
    const errors = type === 'http' ? httpErrors(values, tls?.enabled === true)
      : QUIC_NODES.includes(type) ? quicNodeErrors(values) : {}
    if (type === 'http' || QUIC_NODES.includes(type)) Object.assign(errors, nodeTransportErrors(values))
    for (const [key, message] of Object.entries(errors))
      context.addIssue({ code: 'custom', path: [key], message })
  })
}

export function nodeErrors(values: NodeValues, taken: string[], subscribed?: ReadonlySet<string>) {
  const result = nodeSchema(values, taken, subscribed).safeParse(values)
  const fields: OptionErrors = {}
  for (const issue of result.error?.issues ?? []) fields[String(issue.path[0])] ??= issue.message
  return fields
}
