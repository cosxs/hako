import { z } from 'zod'

import type { OptionErrors } from '@/lib/client-fields'
import type { NodeField, NodeValues } from '@/lib/node-fields'

export const QUIC_NODES = ['hysteria2', 'tuic']
const hy2 = (v: NodeValues) => v.type === 'hysteria2'
const tuic = (v: NodeValues) => v.type === 'tuic'
export const usesRealm = (v: NodeValues) => hy2(v) && !!String(v.realm_server_url ?? '').trim()
export const hopping = (v: NodeValues) => hy2(v) && !usesRealm(v) && v.port_hopping === '1'
const gecko = (v: NodeValues) => hy2(v) && v.obfs_type === 'gecko'
const mapping = (v: NodeValues) => usesRealm(v) && v.realm_ip_version !== '6'
const mappingEnabled = (v: NodeValues) => mapping(v) && v.realm_port_mapping_enabled === '1'

function field(key: string, show: NodeField['show'], options: Partial<NodeField> = {}): NodeField {
  return { key, option: key, label: key, kind: 'text', tab: 'general', show, ...options }
}

const seconds = { duration: 's', unit: '秒' } as const

// Keep the UI labels local to their containing sing-box object. Form prefixes
// distinguish obfs.password, realm.server_url etc. from the basic options.
export const QUIC_NODE_FIELDS: NodeField[] = [
  field('up_mbps', hy2, { unit: 'Mbps' }),
  field('down_mbps', hy2, { unit: 'Mbps' }),
  field('bbr_profile', hy2, { kind: 'select', initial: 'standard', choices: [['standard', 'standard'], ['conservative', 'conservative'], ['aggressive', 'aggressive']] }),
  field('brutal_debug', hy2, { kind: 'switch' }),
  field('disable_chrome_parrot', hy2, { kind: 'switch' }),

  field('port_hopping', (v) => hy2(v) && !usesRealm(v), { option: '', kind: 'switch', label: '端口跳跃' }),
  field('server_ports', hopping, { kind: 'list' }),
  field('hop_interval', hopping, { ...seconds, initial: '30' }),
  field('hop_interval_max', hopping, seconds),

  field('obfs_type', hy2, { label: 'type', tab: 'obfs', kind: 'select', choices: [['', '未设置'], ['salamander', 'salamander'], ['gecko', 'gecko']] }),
  field('obfs_password', (v) => hy2(v) && !!v.obfs_type, { label: 'password', tab: 'obfs', kind: 'password' }),
  field('obfs_min_packet_size', gecko, { label: 'min_packet_size', tab: 'obfs', unit: '字节', initial: '512' }),
  field('obfs_max_packet_size', gecko, { label: 'max_packet_size', tab: 'obfs', unit: '字节', initial: '1200' }),

  field('realm_server_url', hy2, { label: 'server_url', tab: 'realm' }),
  field('realm_token', usesRealm, { label: 'token', tab: 'realm', kind: 'password' }),
  field('realm_realm_id', usesRealm, { label: 'realm_id', tab: 'realm' }),
  field('realm_stun_servers', usesRealm, { label: 'stun_servers', tab: 'realm', kind: 'list' }),
  field('realm_ip_version', usesRealm, { label: 'ip_version', tab: 'realm', kind: 'select', choices: [['', 'IPv4 和 IPv6'], ['4', '4'], ['6', '6']] }),
  field('realm_http_client', usesRealm, { label: 'http_client', tab: 'realm', kind: 'select' }),
  field('realm_port_mapping_enabled', mapping, { label: 'enabled', tab: 'realm', kind: 'switch' }),
  field('realm_port_mapping_timeout', mappingEnabled, { label: 'timeout', tab: 'realm', ...seconds, initial: '10' }),
  field('realm_port_mapping_lifetime', mappingEnabled, { label: 'lifetime', tab: 'realm', duration: 'm', unit: '分钟', initial: '10' }),

  field('congestion_control', tuic, { kind: 'select', initial: 'cubic', choices: [['cubic', 'cubic'], ['new_reno', 'new_reno'], ['bbr', 'bbr']] }),
  field('udp_relay_mode', tuic, { kind: 'select', initial: 'native', choices: [['native', 'native'], ['quic', 'quic']], disabled: (v) => v.udp_over_stream === '1' }),
  field('udp_over_stream', tuic, { kind: 'switch' }),
  field('zero_rtt_handshake', tuic, { kind: 'switch' }),
  field('heartbeat', tuic, { ...seconds, initial: '10' }),
]

export function initQuicNode(values: NodeValues) {
  for (const entry of QUIC_NODE_FIELDS)
    if (entry.initial && !values[entry.key]) values[entry.key] = entry.initial
  if (hy2(values)) {
    values.port_hopping = values.server_ports.length ? '1' : ''
    // Earlier profiles used a password alone to select salamander.
    if (!values.obfs_type && values.obfs_password) values.obfs_type = 'salamander'
    if (values.realm_ip_version === '0') values.realm_ip_version = ''
  }
}

const port = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535

function validRange(value: string) {
  const [start, end, extra] = value.split(':')
  return extra == null && port(start) && port(end) && Number(start) <= Number(end)
}

function validStunServer(value: string) {
  if (z.ipv6().safeParse(value).success) return true
  const match = /^(\[[^\]]+\]|[^\s:/?#@[\]]+)(?::(\d+))?$/.exec(value)
  if (!match || (match[2] && !port(match[2]))) return false
  return !match[1].startsWith('[') || z.ipv6().safeParse(match[1].slice(1, -1)).success
}

export function quicNodeErrors(v: NodeValues): OptionErrors {
  const errors: OptionErrors = {}
  const text = (key: string) => String(v[key] ?? '').trim()
  const items = (key: string) => Array.isArray(v[key]) ? v[key].map((item) => item.trim()).filter(Boolean) : []
  for (const entry of QUIC_NODE_FIELDS) {
    if (!entry.show(v) || entry.disabled?.(v)) continue
    const value = text(entry.key)
    if (entry.choices && !entry.choices.some(([key]) => key === value)) errors[entry.key] = '请选择有效值'
    if (entry.duration && value && (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || Number(value) <= 0 ||
      Number(value) * (entry.duration === 'm' ? 60 : 1) >= 2 ** 63 / 1e9))
      errors[entry.key] = '请填写大于 0 的有效时长'
  }
  if (tuic(v)) {
    if (!z.guid().safeParse(text('uuid')).success) errors.uuid = '请填写有效的 UUID'
    return errors
  }

  for (const key of ['up_mbps', 'down_mbps']) {
    if (text(key) && (!/^\d+$/.test(text(key)) || !Number.isSafeInteger(Number(text(key))))) errors[key] = '请填写非负整数'
  }
  if (hopping(v)) {
    const ranges = items('server_ports')
    if (!ranges.length || !ranges.every(validRange))
      errors.server_ports = '请填写 1 到 65535 内的端口范围，例如 20000:30000，起始端口不能大于结束端口'
    if (text('hop_interval_max') && Number(text('hop_interval_max')) < Number(text('hop_interval') || 30))
      errors.hop_interval_max = '不能小于 hop_interval'
  }
  if (v.obfs_type && !v.obfs_password) errors.obfs_password = '请填写混淆密码'
  if (gecko(v)) {
    const min = text('obfs_min_packet_size') || '512'
    const max = text('obfs_max_packet_size') || '1200'
    for (const [key, value] of [['obfs_min_packet_size', min], ['obfs_max_packet_size', max]])
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 2048) errors[key] = '请填写 1 到 2048 之间的整数'
    if (Number(min) > Number(max)) errors.obfs_max_packet_size = '不能小于 min_packet_size'
  }
  if (usesRealm(v)) {
    const url = text('realm_server_url')
    if (!/^https?:\/\/[^/\s?#]+\S*$/i.test(url) || !URL.canParse(url)) errors.realm_server_url = '请填写有效的 HTTP 或 HTTPS 地址'
    if (!text('realm_realm_id')) errors.realm_realm_id = '请填写 Realm ID'
    const servers = items('realm_stun_servers')
    if (!servers.length || !servers.every(validStunServer)) errors.realm_stun_servers = '请填写 STUN 服务器，例如 stun.example.com:3478'
  }
  return errors
}
