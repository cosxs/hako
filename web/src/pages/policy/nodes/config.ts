import {
  byteSize, headerOptions, headerRows, isObject, multiplexErrors,
  udpOverTcpErrors, type OptionErrors,
} from '@/lib/client-fields'
import { addItem, editItem, list, mergeDraft, text } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { dialErrors, dialValues } from '@/lib/dial'
import { durationField } from '@/lib/duration'
import { tagError } from '@/lib/outbounds'
import { label, type OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { tlsErrors, tlsOptions } from '@/lib/tls'
import { nestedFields, nodeInput, nodePatch, type NodeField, type NodeValues } from '@/pages/policy/nodes/draft'
import {
  multiplexOn, NODE_FIELDS, nodeTlsGroups, TLS_REQUIRED, TLS_TYPES, tlsRequired, uot, VMESS_SECURITY,
} from '@/pages/policy/nodes/fields'
import { QUIC_NODES, quicNodeErrors } from '@/pages/policy/nodes/quic'
import { httpErrors, nodeTransportErrors } from '@/pages/policy/nodes/transport'
import type { Outbound } from '@/sing-box/config'
import type { Headers } from '@/sing-box/shared/dial'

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
  if (type === 'naive' && v?.quic && v.connection_receive_window == null && v.quic_session_receive_window != null)
    draft.connection_receive_window = text(v.quic_session_receive_window)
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

export function nodeOptions(draft: NodeValues, original?: Outbound): Outbound {
  const saved = original?.type === draft.type ? original : undefined
  const options: Outbound = { ...draft.dial, type: draft.type, tag: draft.tag.trim() }
  for (const field of NODE_FIELDS) {
    if (!field.option || !field.show(draft) || field.disabled?.(draft)) continue
    const value = nativeField(draft, field)
    if (value !== undefined) Object.assign(options, nodePatch(options, field, value))
  }
  // Retain configured subtrees when an option is switched off. Don't emit
  // untouched form defaults on new nodes or carry them across protocols.
  const tls = tlsRequired(draft) || draft.tls.enabled === true
  if (TLS_TYPES.includes(draft.type) && (tls || saved?.tls))
    options.tls = { ...tlsOptions(draft.tls), enabled: tls }
  if (uot(draft) || isObject(saved?.udp_over_tcp))
    options.udp_over_tcp = { enabled: uot(draft), version: Number(draft.udp_over_tcp.version ?? 2) }
  if (multiplexOn(draft) || saved?.multiplex) {
    const mux: NodeValues['multiplex'] = { ...draft.multiplex, enabled: multiplexOn(draft) }
    if (!saved?.multiplex?.brutal && (!isObject(mux.brutal) || !mux.brutal.enabled)) delete mux.brutal
    options.multiplex = mux
  }
  return options
}

// Copies use the complete original, including fields without controls. A
// protocol switch deliberately drops properties owned by the old protocol.
export function saveNode(profile: Profile, item: OutboundItem | null, copy: boolean, draft: NodeValues) {
  const next = nodeOptions(draft, item?.value)
  if (!item) return applyEdits(profile, addItem('outbound', next))
  const old = nodeOptions(nodeValues(item), item.value)
  if (item.value.type === 'naive' && item.value.quic_session_receive_window != null) {
    old.quic_session_receive_window = item.value.quic_session_receive_window
    if (item.value.connection_receive_window == null) delete old.connection_receive_window
  }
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
  const conflict = tag.trim() ? tagError(tag.trim(), taken, subscribed) : '请填写节点标签'
  if (conflict) errors.tag = conflict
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
