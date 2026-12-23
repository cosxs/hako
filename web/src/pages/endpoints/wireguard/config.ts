import { z } from 'zod'

import type { OptionErrors } from '@/lib/client-fields'
import { list, mergeDraft, text } from '@/lib/config'
import { dialErrors, dialValues } from '@/lib/dial'
import { interfaceNameError, prefixErrors, prefixList } from '@/lib/ip-prefix'
import type { EndpointItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { request } from '@/api/client'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'
import { endpointTagError, validInteger, type TabErrors } from '@/pages/endpoints/config'
import type { Endpoint, WireGuardPeer } from '@/sing-box/config'

const keyPattern = /^[A-Za-z0-9+/]{43}=$/
const keyError = '请填写 Base64 编码的 32 字节密钥'
const host = z.union([z.ipv4(), z.ipv6(), z.hostname()])

export async function generateKeypair() {
  const pair = await request<{ private_key: string; public_key: string; error?: string }>('wireguard_keypair')
  if (!keyPattern.test(pair.private_key) || !keyPattern.test(pair.public_key))
    throw new Error(pair.error || '无法生成 WireGuard 密钥对')
  return pair
}

function reservedBytes(input: WireGuardPeer['reserved']) {
  if (typeof input === 'string' && /^[A-Za-z0-9+/]{4}$/.test(input))
    return Array.from(atob(input), c => String(c.charCodeAt(0)))
  return [0, 1, 2].map(index => text(input?.[index]))
}

export function peerValues(peer?: WireGuardPeer) {
  return {
    tag: peer?.tag ?? '',
    address: peer?.address ?? '',
    port: text(peer?.port),
    public_key: peer?.public_key ?? '',
    pre_shared_key: peer?.pre_shared_key ?? '',
    allowed_ips: peer?.allowed_ips != null ? list(peer.allowed_ips) : undefined,
    persistent_keepalive_interval: text(peer?.persistent_keepalive_interval),
    reserved: reservedBytes(peer?.reserved),
  }
}

export type PeerValues = ReturnType<typeof peerValues>

export function peerErrors(draft: PeerValues, others: WireGuardPeer[] = []) {
  const errors: OptionErrors = {}
  const address = draft.address.trim()
  if (address && (!host.safeParse(address).success || (/^[\d.]+$/.test(address) && !z.ipv4().safeParse(address).success)))
    errors.address = '请填写 IP 地址或主机名'
  if (!validInteger(draft.port, 65535)) errors.port = '请填写 0 到 65535 之间的整数'
  if (!keyPattern.test(draft.public_key.trim())) errors.public_key = keyError
  else if (others.some(peer => peer.public_key === draft.public_key.trim())) errors.public_key = '该对等方公钥已存在'
  if (draft.pre_shared_key.trim() && !keyPattern.test(draft.pre_shared_key.trim())) errors.pre_shared_key = keyError
  if (draft.allowed_ips) {
    const prefix = Object.values(prefixErrors(draft.allowed_ips, 'allowed_ips'))[0]
    if (prefix) errors.allowed_ips = prefix
  }
  const tag = draft.tag.trim()
  if (tag && others.some(peer => peer.tag === tag)) errors.tag = '对等方标签已存在'
  if (tag && draft.allowed_ips) errors.tag = 'tag 与 allowed_ips 不能混用'
  if (!validInteger(draft.persistent_keepalive_interval, 65535)) errors.persistent_keepalive_interval = '请填写 0 到 65535 之间的整数'
  if (draft.reserved.some(Boolean) && !draft.reserved.every(v => v.trim() && validInteger(v, 255)))
    errors.reserved = '请填写 3 个 0 到 255 之间的整数，或全部留空'
  return errors
}

function peerOptions(draft: PeerValues): WireGuardPeer {
  return {
    address: draft.address.trim() || undefined,
    port: Number(draft.port) || undefined,
    public_key: draft.public_key.trim(),
    pre_shared_key: draft.pre_shared_key.trim() || undefined,
    ...(draft.allowed_ips ? { allowed_ips: prefixList(draft.allowed_ips) } : { tag: draft.tag.trim() || undefined }),
    persistent_keepalive_interval: Number(draft.persistent_keepalive_interval) || undefined,
    reserved: draft.reserved.some(Boolean) ? draft.reserved.map(Number) : undefined,
  }
}

// The peers array is written as a unit. Patch the selected peer before
// replacing it so edits never normalize other peers or drop unknown fields.
export function savePeer(peer: WireGuardPeer | null, draft: PeerValues): WireGuardPeer {
  const next = peerOptions(draft)
  return peer ? mergeDraft(peer, peerOptions(peerValues(peer)), next) as WireGuardPeer : next
}

export function wireguardValues(section: EndpointItem | null) {
  const v = section?.value
  return {
    tag: v?.tag ?? '',
    system: !!v?.system,
    name: v?.name ?? '',
    mtu: String(v?.mtu || 1408),
    address: list(v?.address),
    private_key: v?.private_key ?? '',
    listen_port: text(v?.listen_port),
    workers: text(v?.workers),
    on_demand: !!v?.on_demand,
    peers: v?.peers ?? [],
    udpNat: udpNatValues(v),
    dial: dialValues(v),
  }
}

export type WireGuardValues = ReturnType<typeof wireguardValues>

export const wireguardTabs = { general: '基本', peers: '对等方', udpNat: 'UDP NAT', dial: '拨号字段' }

type WireGuardTab = keyof typeof wireguardTabs

export function wireguardErrors(profile: Profile, section: EndpointItem | null, draft: WireGuardValues, subscribed?: ReadonlySet<string>) {
  const errors: OptionErrors = {}
  const conflict = endpointTagError(profile, section, draft.tag, subscribed)
  if (conflict) errors.tag = conflict
  const name = interfaceNameError(draft.name)
  if (draft.system && name) errors.name = name
  if (!validInteger(draft.mtu, 0xffffffff)) errors.mtu = '请填写 32 位无符号整数'
  if (!validInteger(draft.listen_port, 65535)) errors.listen_port = '请填写 0 到 65535 之间的整数'
  if (!validInteger(draft.workers, Number.MAX_SAFE_INTEGER)) errors.workers = '请填写非负整数'
  if (!keyPattern.test(draft.private_key.trim())) errors.private_key = keyError
  const prefix = Object.values(prefixErrors(draft.address))[0]
  if (prefix) errors.address = prefix
  const result: TabErrors<WireGuardTab> = {
    general: errors,
    peers: draft.peers.length ? {} : { peers: '请至少添加一个对等方' },
    udpNat: udpNatErrors(draft.udpNat),
    dial: dialErrors(draft.dial),
  }
  return result
}

export function wireguardOptions(draft: WireGuardValues): Endpoint {
  return {
    type: 'wireguard',
    tag: draft.tag.trim(),
    system: draft.system || undefined,
    name: draft.name.trim() || undefined,
    mtu: Number(draft.mtu) || undefined,
    address: prefixList(draft.address),
    private_key: draft.private_key.trim(),
    listen_port: Number(draft.listen_port) || undefined,
    peers: draft.peers,
    workers: Number(draft.workers) || undefined,
    on_demand: draft.on_demand || undefined,
    ...udpNatOptions(draft.udpNat),
    ...draft.dial,
  }
}
