import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'

import { authUserErrors, readAuthUsers } from '@/lib/auth-users'
import { applyNativeEdits, itemsOf, list, readNative, readSource, sameValue, type ConfigItem, type NativeSnapshot } from '@/lib/config'
import { listenErrors, listenOptions, listenValues, type ListenErrors, type TimeoutFormat } from '@/lib/listen'
import { macList, normalizeMac } from '@/lib/mac-addresses'
import { label, type Profile } from '@/lib/policy'
import { call } from '@/lib/ubus'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'
import { udpTimeoutSeconds } from '@/lib/udp-timeout'
import type { InboundOptions } from '@/sing-box/inbound'

// The device owns its inbounds. Only TUN manages transparent routing.
export type Inbound = ConfigItem<'inbound', InboundOptions>
export type Device = NativeSnapshot<Inbound>

export const readInbounds = () => readNative<'inbound', InboundOptions>('inbound')

export const deviceQuery = queryOptions({
  queryKey: ['hako', 'device'],
  queryFn: readInbounds,
})

const isV6 = (address: string) => address.includes(':')

export const TPROXY_NETWORKS = { '': '全部', tcp: 'TCP', udp: 'UDP' }

// The native file also accepts a list. Leave network out for both protocols.
function tproxyNetwork(value: InboundOptions['network']) {
  const protocols = [...new Set(list(value))]
  if (protocols.length === 2 && protocols.includes('tcp') && protocols.includes('udp')) return ''
  return protocols.join(', ')
}

export function inboundLabel(item: Inbound) {
  return item.value.tag || item.id
}

export function editableInbound(item: Inbound) {
  const type = item.value.type
  if (item.extra.hidden) return false
  if (type === 'tun') return item.id === 'tun'
  return !item.extra.builtin && (type === 'mixed' || type === 'tproxy')
}

export function inboundGroups(device: Device) {
  const builtin = device.items.filter(s => s.value.type === 'tun' && s.id === 'tun')
  return { builtin, custom: device.items.filter(s => !builtin.includes(s)) }
}

export function primaryMixed(device: Device) {
  return device.items.find(s => s.value.type === 'mixed' && editableInbound(s))
}

export const inboundEnabled = (item: Inbound) => item.extra.enabled

// sing-tun skips its output hooks if the interface selection leaves out lo.
export function routerExcluded(device: Device) {
  const tun = device.items.find(item => item.id === 'tun' && item.value.type === 'tun')
  if (!tun?.extra.enabled || !tun.value.auto_route) return true
  const included = list(tun.value.include_interface)
  return (included.length > 0 && !included.includes('lo')) || list(tun.value.exclude_interface).includes('lo')
}

export function inboundValues(device: Device, section: Inbound | null, create: 'mixed' | 'tproxy' = 'mixed') {
  const options = section?.value
  const type = options?.type ?? create
  const tun = type === 'tun' ? options : undefined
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
  let timeout = tun ? '' : String(options?.udp_timeout ?? '')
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
    udpNat: udpNatValues(options),
    tunName: tun?.interface_name ?? '',
    tunAddress: list(tun?.address),
    tunMtu: String(tun?.mtu ?? ''),
    tunExcludeMptcp: tun?.exclude_mptcp ?? false,
    tunStrictRoute: tun?.strict_route ?? false,
    tunMultiQueue: tun?.multi_queue ?? false,
    tunRouteAddress: list(tun?.route_address),
    tunRouteSets: list(tun?.route_address_set),
    tunBypassSets: list(tun?.route_exclude_address_set),
    tunIncludeInterface: list(tun?.include_interface),
    tunExcludeInterface: list(tun?.exclude_interface),
    tunIncludeMac: macList(list(tun?.include_mac_address)),
    tunExcludeMac: macList(list(tun?.exclude_mac_address)),
    routeExcludeAddress: list(tun?.route_exclude_address),
  }
}

export function ruleSetChoices(profile: Profile): Record<string, string> {
  return Object.fromEntries(itemsOf(profile, 'rule_set').map((section) => [label(section), label(section)]))
}

const cidr4 = z.cidrv4()
// Zod accepts fractional IPv6 prefix lengths. sing-box needs an integer.
const cidr6 = z.cidrv6().regex(/\/\d+$/)

// the items of a list as saved: trimmed, the empty ones dropped
const items = (values: string[]) => values.map((value) => value.trim()).filter(Boolean)

// Interface IPs must be unique. Routes are optional and the same IP can
// appear with different prefix lengths.
export function tunAddressErrors(values: string[], field: 'address' | 'route_address' | 'route_exclude_address' = 'address'): Record<number, string> {
  const errors: Record<number, string> = {}
  const seen = new Set<string>()
  if (field === 'address' && !items(values).length) return { 0: '请至少填写一个 IPv4 或 IPv6 地址及前缀长度' }
  values.forEach((input, index) => {
    const value = input.trim()
    if (!value) return
    const ipv6 = isV6(value)
    if (!(ipv6 ? cidr6 : cidr4).safeParse(value).success) {
      errors[index] = field === 'address'
        ? '请填写有效的 CIDR 地址，例如 172.19.0.1/30 或 fdfe:dcba:9876::1/126'
        : '请填写有效的目标地址段，例如 203.0.113.0/24 或 2001:db8::/32'
      return
    }
    if (field !== 'address') return
    const address = value.split('/')[0]
    const key = ipv6 ? new URL(`http://[${address}]`).hostname : address
    if (seen.has(key)) errors[index] = '该 IP 地址已填写'
    seen.add(key)
  })
  return errors
}

export type InboundValues = ReturnType<typeof inboundValues>
type InboundErrors = Partial<Record<Exclude<keyof InboundValues, 'listener'>, string>> & { listener?: ListenErrors }

const listenIp = z.union([z.ipv4(), z.ipv6()])

function overlapping(a: string, b: string) {
  const canonical = (address: string) => isV6(address) && listenIp.safeParse(address).success
    ? new URL(`http://[${address}]`).hostname : address
  const left = canonical(a)
  const right = canonical(b)
  if (left === right || left === '[::]' || right === '[::]') return true
  return !isV6(a) && !isV6(b) && (a === '0.0.0.0' || b === '0.0.0.0')
}

export function inboundErrors(device: Device, section: Inbound | null, value: InboundValues): InboundErrors {
  const type = value.type
  const errors: InboundErrors = {}
  const others = device.items.filter(s => s.id !== section?.id)
  if (type !== 'tun') {
    const tag = value.tag.trim()
    if (!tag || /[\r\n]/.test(tag)) errors.tag = '请填写入站标签'
    else if (tag === 'dns-in' || others.some(s => inboundLabel(s) === tag)) errors.tag = '入站标签已被使用'
    if (type === 'mixed' && (!value.users || Object.keys(authUserErrors(value.users)).length))
      errors.users = '请检查用户列表'
    const listener = listenErrors(value.listener, value.timeoutFormat)
    if (!listener.listen && !listener.listen_port) {
      const conflict = others.find((s) => s.value.listen_port === Number(value.listener.listen_port)
        && (inboundEnabled(s) || !section) && overlapping(value.listener.listen.trim(), s.value.listen || '::'))
      if (Number(value.listener.listen_port) === 1053 && device.items.some(s => s.id === 'tun'))
        listener.listen_port = '监听端口与 TUN 的 DNS 监听冲突'
      else if (conflict) listener.listen_port = `监听端口与 ${inboundLabel(conflict)} 冲突`
    }
    if (Object.keys(listener).length) errors.listener = listener
  }
  if (type === 'tun') {
    const name = value.tunName.trim()
    if (new TextEncoder().encode(name).length > 15 || /[\s/:]/.test(name) || name === '.' || name === '..')
      errors.tunName = '接口名最多 15 字节，不能使用空白、斜杠、冒号或单独的 . 和 ..'
    if (value.tunMtu.trim() && !(/^\d+$/.test(value.tunMtu.trim()) && Number(value.tunMtu) >= 1280 && Number(value.tunMtu) <= 65535))
      errors.tunMtu = '请填写 1280 到 65535 之间的整数，或留空'
    if (value.tunIncludeInterface.length && value.tunExcludeInterface.length)
      errors.tunExcludeInterface = '请清空其中一个接口列表'
    if (value.tunIncludeMac.length && value.tunExcludeMac.length)
      errors.tunExcludeMac = '请清空其中一个 MAC 地址列表'
    for (const key of ['tunIncludeMac', 'tunExcludeMac'] as const)
      if (value[key].some((item) => !normalizeMac(item))) errors[key] = '请移除无效的 MAC 地址'
    for (const [key, field] of [['tunAddress', 'address'], ['tunRouteAddress', 'route_address'], ['routeExcludeAddress', 'route_exclude_address']] as const) {
      const error = Object.values(tunAddressErrors(value[key], field))[0]
      if (error) errors[key] = error
    }
  }
  if (type === 'tproxy' && !Object.hasOwn(TPROXY_NETWORKS, value.network)) errors.network = '请选择全部、TCP 或 UDP'
  if (type !== 'mixed' && Object.keys(udpNatErrors(value.udpNat)).length) errors.udpNat = '请检查 UDP NAT 字段'
  return errors
}

function validate(device: Device, section: Inbound | null, values: InboundValues) {
  const error = Object.values(inboundErrors(device, section, values))[0]
  if (error) throw new Error(typeof error === 'string' ? error : Object.values(error)[0])
}

// Inbounds are shared by all profiles. A rename or deletion must not leave
// a DNS or routing condition pointing at a missing tag.
async function ensureUnused(device: Device, section: Inbound) {
  const tag = inboundLabel(section)
  const ref = device.items.find(s => s.value.detour === tag)
  if (ref) throw new Error(`入站 ${inboundLabel(ref)} 的 detour 仍在使用 ${tag}`)
  const { profiles } = await call<{ profiles: { name: string; title: string }[] }>('luci.hako', 'profiles')
  const { ruleTree } = await import('@/lib/rule-references')
  const refers = (rule: Record<string, unknown>) => ruleTree(rule).some((part) => list(part.inbound).includes(tag))
  for (const profile of profiles) {
    const source = await readSource(profile.name)
    if ([...itemsOf(source, 'route_rule'), ...itemsOf(source, 'dns_rule')].some(item => refers(item.value)))
      throw new Error(`配置「${profile.title || profile.name}」的规则仍在使用入站 ${tag}，请先修改引用`)
  }
}

// Each protocol only projects the controls it owns. Compare two projections
// so untouched native fields keep their exact units, defaults and list shapes.
function editableOptions(draft: InboundValues): Partial<InboundOptions> {
  if (draft.type === 'tun') {
    return {
      interface_name: draft.tunName.trim() || undefined,
      address: items(draft.tunAddress),
      mtu: Number(draft.tunMtu) || undefined,
      exclude_mptcp: draft.tunExcludeMptcp || undefined,
      strict_route: draft.tunStrictRoute || undefined,
      multi_queue: draft.tunMultiQueue || undefined,
      route_address: items(draft.tunRouteAddress),
      route_exclude_address: items(draft.routeExcludeAddress),
      route_address_set: draft.tunRouteSets,
      route_exclude_address_set: draft.tunBypassSets,
      include_interface: draft.tunIncludeInterface,
      exclude_interface: draft.tunExcludeInterface,
      include_mac_address: macList(draft.tunIncludeMac),
      exclude_mac_address: macList(draft.tunExcludeMac),
      ...udpNatOptions(draft.udpNat),
    }
  }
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

function inboundPatch(before: Partial<InboundOptions>, after: Partial<InboundOptions>) {
  const value: Partial<InboundOptions> = {}
  const unset: (keyof InboundOptions)[] = []
  const keys = Object.keys({ ...before, ...after }) as (keyof InboundOptions)[]
  for (const key of keys) {
    const prev = before[key]
    const next = after[key]
    if (sameValue(prev, next) || (prev === undefined && next === false)) continue
    if (next === undefined || (Array.isArray(next) && !next.length)) {
      if (prev !== undefined) unset.push(key)
    } else {
      Object.assign(value, { [key]: next })
    }
  }
  return { value, unset }
}

export async function saveInbound(device: Device, section: Inbound | null, values: InboundValues) {
  if (section && !editableInbound(section)) throw new Error('该入站由 Hako 管理')
  if (section && section.value.type !== values.type) throw new Error('入站类型已变化，请刷新')
  validate(device, section, values)
  const after = editableOptions(values)
  if (!section) {
    if (values.type !== 'mixed' && values.type !== 'tproxy') throw new Error('请编辑内置 TUN')
    const { value } = inboundPatch({}, after)
    return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
      action: 'add', kind: 'inbound', id: values.type + '_' + Date.now(),
      value: { ...value, type: values.type }, extra: { enabled: false },
    }])
  }
  const before = editableOptions(inboundValues(device, section))
  if (before.tag !== after.tag) await ensureUnused(device, section)
  const { value, unset } = inboundPatch(before, after)
  if (!Object.keys(value).length && !unset.length) return
  return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
    action: 'set', kind: 'inbound', id: section.id, value, unset,
  }])
}

export async function setInboundEnabled(device: Device, section: Inbound, on: boolean) {
  if (!editableInbound(section)) throw new Error('该入站由 Hako 管理')
  if (on) validate(device, section, inboundValues(device, section))
  return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
    action: 'set', kind: 'inbound', id: section.id, extra: { enabled: on },
  }])
}

export async function deleteInbound(device: Device, section: Inbound) {
  if (!editableInbound(section) || section.value.type === 'tun') throw new Error('内置入站不可删除')
  await ensureUnused(device, section)
  return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
    action: 'delete', kind: 'inbound', id: section.id,
  }])
}
