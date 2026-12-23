import { z } from 'zod'

import { authUserErrors, readAuthUsers } from '@/lib/auth-users'
import { list } from '@/lib/config'
import { listenErrors, listenOptions, listenValues, type ListenErrors, type TimeoutFormat } from '@/lib/listen'
import { inboundEnabled, inboundLabel, type Device, type Inbound } from '@/lib/inbounds/device'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'
import { udpTimeoutSeconds } from '@/lib/udp-timeout'
import type { InboundOptions } from '@/sing-box/inbound'

export const TPROXY_NETWORKS = { '': '全部', tcp: 'TCP', udp: 'UDP' }

// The native file also accepts a list. Leave network out for both protocols.
function tproxyNetwork(value: InboundOptions['network']) {
  const protocols = [...new Set(list(value))]
  if (protocols.length === 2 && protocols.includes('tcp') && protocols.includes('udp')) return ''
  return protocols.join(', ')
}

export type ListenerType = 'mixed' | 'tproxy'

export function listenerValues(device: Device, section: Inbound | null, type: ListenerType) {
  const options = section?.value
  const other = device.items
  let tag = section ? inboundLabel(section) : type + '-in'
  let listenPort = String(options?.listen_port ?? '')
  if (!section) {
    for (let i = 2; other.some(s => inboundLabel(s) === tag); i++) tag = type + '-in-' + i
    let port = type === 'tproxy' ? 7893 : 7890
    while (other.some(s => s.value.listen_port === port)) port++
    listenPort = String(port)
  }
  const timeoutFormat: TimeoutFormat = type === 'tproxy' ? 'seconds' : 'duration'
  let timeout = String(options?.udp_timeout ?? '')
  if (type === 'tproxy') timeout = udpTimeoutSeconds(timeout)
  if (type === 'mixed' && /^\d+$/.test(timeout)) timeout += 's'
  const listener = listenValues({
    ...options,
    listen: options?.listen || '::',
    listen_port: listenPort,
    udp_timeout: timeout,
  })
  return {
    type,
    tag,
    listener,
    timeoutFormat,
    network: tproxyNetwork(options?.network),
    users: readAuthUsers(options?.users),
    udpNat: udpNatValues(options, false),
  }
}

export type ListenerValues = ReturnType<typeof listenerValues>
export type ListenerErrors = Partial<Record<Exclude<keyof ListenerValues, 'listener'>, string>> & { listener?: ListenErrors }

const isV6 = (address: string) => address.includes(':')
const listenIp = z.union([z.ipv4(), z.ipv6()])

function overlapping(a: string, b: string) {
  const canonical = (address: string) => isV6(address) && listenIp.safeParse(address).success
    ? new URL(`http://[${address}]`).hostname : address
  const left = canonical(a)
  const right = canonical(b)
  if (left === right || left === '[::]' || right === '[::]') return true
  return !isV6(a) && !isV6(b) && (a === '0.0.0.0' || b === '0.0.0.0')
}

export function usesDefaultDns(device: Device) {
  const active = device.items.filter(inboundEnabled)
  const tun = active.find(s => s.value.type === 'tun' && s.value.auto_route)
  return !!tun && tun.value.dns_mode !== 'disabled' && !active.some(s => s.value.tag === 'dns-in')
}

function networksOverlap(type: string, network: string, other: InboundOptions) {
  const first = type === 'mixed' ? 'tcp' : network
  const second = other.type === 'mixed' ? 'tcp' : tproxyNetwork(other.network)
  return !first || !second || first === second
}

export function listenerErrors(device: Device, section: Inbound | null, value: ListenerValues) {
  const type = value.type
  const errors: ListenerErrors = {}
  const others = device.items.filter(s => s.id !== section?.id)
  const tag = value.tag.trim()
  if (!tag || /[\r\n]/.test(tag)) errors.tag = '请填写入站标签'
  else if (tag === 'dns-in' || others.some(s => inboundLabel(s) === tag)) errors.tag = '入站标签已被使用'
  if (type === 'mixed' && (!value.users || Object.keys(authUserErrors(value.users)).length))
    errors.users = '请检查用户列表'
  const listener = listenErrors(value.listener, value.timeoutFormat)
  if (!listener.listen && !listener.listen_port) {
    const port = Number(value.listener.listen_port)
    const conflict = others.find(s => inboundEnabled(s) && s.value.listen_port === port
      && (s.value.netns ?? '') === value.listener.netns.trim()
      && (!s.value.bind_interface || !value.listener.bind_interface.trim() || s.value.bind_interface === value.listener.bind_interface.trim())
      && overlapping(value.listener.listen.trim(), s.value.listen || '::')
      && networksOverlap(type, value.network, s.value))
    if (port === 1053 && !value.listener.netns.trim() && usesDefaultDns(device))
      listener.listen_port = '监听端口与 TUN 的 DNS 监听冲突'
    else if (conflict) listener.listen_port = `监听端口与 ${inboundLabel(conflict)} 冲突`
  }
  if (Object.keys(listener).length) errors.listener = listener
  if (type === 'tproxy' && !Object.hasOwn(TPROXY_NETWORKS, value.network)) errors.network = '请选择全部、TCP 或 UDP'
  if (type !== 'mixed' && Object.keys(udpNatErrors(value.udpNat)).length) errors.udpNat = '请检查 UDP NAT 字段'
  return errors
}

export function listenerOptions(draft: ListenerValues): Partial<InboundOptions> {
  const listener = { tag: draft.tag.trim(), ...listenOptions(draft.listener, draft.timeoutFormat) }
  if (draft.type === 'tproxy') {
    return { ...listener, network: draft.network || undefined, ...udpNatOptions(draft.udpNat) }
  }
  return {
    ...listener,
    ...Object.fromEntries(Object.entries(draft.listener).filter(([, v]) => typeof v === 'boolean')),
    users: draft.users ?? [],
  }
}
