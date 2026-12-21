import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'

import { listenErrors, listenOptions, listenValues, type ListenErrors, type ListenValues } from '@/lib/listen'
import { macList, normalizeMac } from '@/lib/mac-addresses'
import { label, type Profile } from '@/lib/policy'
import { call } from '@/lib/ubus'
import { applying, deleteSection, flag, getConfig, setOptions, writeSection, type ConfigSection } from '@/lib/config'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'

// The device owns its inbounds. Only TUN manages transparent routing.
export type Device = { sections: ConfigSection[] }

export const deviceQuery = queryOptions({
  queryKey: ['hako', 'device'],
  queryFn: async (): Promise<Device> => ({ sections: await getConfig('hako') }),
})

function text(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

function list(value: string | string[] | undefined) {
  return Array.isArray(value) ? value : value ? [value] : []
}

function sectionNamed(sections: ConfigSection[], name: string) {
  return sections.find((section) => section['.name'] === name) ?? null
}

const isV6 = (address: string) => address.includes(':')

export type InboundType = 'tun' | 'tproxy' | 'mixed'
export type Inbound = ConfigSection & { type: InboundType }
export const TPROXY_NETWORKS = { '': '全部', tcp: 'TCP', udp: 'UDP' }

// The native file also accepts a list. Leave network out for both protocols.
function tproxyNetwork(value: ConfigSection[string] | undefined) {
  const protocols = [...new Set(list(value))]
  if (protocols.length === 2 && protocols.includes('tcp') && protocols.includes('udp')) return ''
  return protocols.join(', ')
}

export function editableInbound(section: ConfigSection): section is Inbound {
  if (section['.type'] !== 'inbound' || flag(section.hidden)) return false
  return section.type === 'mixed' || section.type === 'tproxy' || (section.type === 'tun' && section['.name'] === 'tun')
}

export function inboundGroups(device: Device) {
  const rows = device.sections.filter(s => s['.type'] === 'inbound')
  const builtin = rows.filter(s => s.type === 'tun' && s['.name'] === 'tun')
  return { builtin, custom: rows.filter(s => !builtin.includes(s)) }
}

export function primaryMixed(device: Device) {
  return inboundGroups(device).custom.find((s): s is Inbound => editableInbound(s) && s.type === 'mixed')
}

export const inboundEnabled = (section: ConfigSection) => section.enabled !== '0'

// sing-tun skips its output hooks if the interface selection leaves out lo.
export function routerExcluded(sections: ConfigSection[]) {
  const tun = sectionNamed(sections, 'tun')
  if (!tun || !inboundEnabled(tun) || !flag(tun.auto_route)) return true
  const included = list(tun.include_interface)
  return (included.length > 0 && !included.includes('lo')) || list(tun.exclude_interface).includes('lo')
}

function inboundListener(section: Inbound | null, port = text(section?.listen_port)) {
  return listenValues({
    ...(section?.type === 'tproxy' ? section : {}),
    listen: text(section?.listen) || '::',
    listen_port: port,
    // UDP NAT owns this setting, including legacy integer-second values.
    udp_timeout: '',
  })
}

function listenerChanges(section: Inbound | null, listener: ListenValues) {
  const prev = inboundListener(section)
  const options = listenOptions(listener)
  const changes: Record<string, string> = {}
  for (const key of Object.keys(listener) as (keyof ListenValues)[]) {
    if (key === 'udp_timeout' || (section && listener[key] === prev[key])) continue
    changes[key] = options[key] === true ? '1' : String(options[key] ?? '')
  }
  return changes
}

export function inboundValues(device: Device, section: Inbound | null, create: 'mixed' | 'tproxy' = 'mixed') {
  const type = section?.type ?? create
  const tun = sectionNamed(device.sections, 'tun')
  const other = device.sections.filter((s) => s['.type'] === 'inbound')
  let tag = section ? label(section) : `${type}-in`
  let listenPort = text(section?.listen_port)
  if (!section) {
    for (let i = 2; other.some((s) => label(s) === tag); i++) tag = `${type}-in-${i}`
    let port = type === 'tproxy' ? 7893 : 7890
    while (other.some((s) => Number(s.listen_port) === port)) port++
    listenPort = String(port)
  }
  return {
    type,
    tag,
    listener: inboundListener(section, listenPort),
    network: tproxyNetwork(section?.network),
    username: text(section?.username),
    password: text(section?.password),
    udpNat: udpNatValues(section),
    tunName: text(tun?.interface_name),
    tunAddress: list(tun?.address),
    tunMtu: text(tun?.mtu),
    tunExcludeMptcp: flag(tun?.exclude_mptcp),
    tunStrictRoute: flag(tun?.strict_route),
    tunMultiQueue: flag(tun?.multi_queue),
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
  return Object.fromEntries(profile.sections.filter((section) => section['.type'] === 'rule_set').map((section) => [section['.name'], label(section)]))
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
export type InboundErrors = Partial<Record<Exclude<keyof InboundValues, 'listener'>, string>> & { listener?: ListenErrors }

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
  const others = device.sections.filter((s) => s['.type'] === 'inbound' && s['.name'] !== section?.['.name'])
  if (type !== 'tun') {
    const tag = value.tag.trim()
    if (!tag || /[\r\n]/.test(tag)) errors.tag = '请填写入站标签'
    else if (tag === 'dns-in' || others.some((s) => label(s) === tag)) errors.tag = '入站标签已被使用'
    if (type === 'mixed' && value.username.trim() && !value.password) errors.password = '请填写密码'
    const listener = listenErrors(value.listener) ?? {}
    if (!listener.listen && !listener.listen_port) {
      const conflict = others.find((s) => Number(s.listen_port) === Number(value.listener.listen_port)
        && (s.enabled !== '0' || !section) && overlapping(value.listener.listen.trim(), text(s.listen) || '::'))
      if (Number(value.listener.listen_port) === 1053 && sectionNamed(device.sections, 'tun'))
        listener.listen_port = '监听端口与 TUN 的 DNS 监听冲突'
      else if (conflict) listener.listen_port = `监听端口与 ${label(conflict)} 冲突`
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
async function ensureUnused(section: Inbound) {
  const tag = label(section)
  const ref = (await getConfig('hako')).find(s => s['.type'] === 'inbound' && s.detour === tag)
  if (ref) throw new Error(`入站 ${label(ref)} 的 detour 仍在使用 ${tag}`)
  const { profiles } = await call<{ profiles: { name: string; title: string }[] }>('luci.hako', 'profiles')
  const { names, readDnsRows, ruleTree } = await import('@/lib/dns-rule-data')
  const refers = (rule: Record<string, unknown>) => ruleTree(rule).some((part) => names(part.inbound).includes(tag))
  for (const profile of profiles) {
    const sections = await getConfig(`profile:${profile.name}`)
    const used = sections.some((row) => ['route_rule', 'route_subrule'].includes(row['.type']) &&
      refers(row.json ? JSON.parse(String(row.json)) : row))
    if (used || readDnsRows({ sections }).some(({ rule }) => refers(rule)))
      throw new Error(`配置「${profile.title || profile.name}」的规则仍在使用入站 ${tag}，请先修改引用`)
  }
}

// New custom listeners start disabled. Enabling one never changes TUN.
export async function saveInbound(device: Device, section: Inbound | null, values: InboundValues) {
  if (section && !editableInbound(section)) throw new Error('该入站由 Hako 管理')
  validate(device, section, values)
  if (values.type !== 'tun') {
    if (section && label(section) !== values.tag.trim()) await ensureUnused(section)
    const type = values.type
    const fields: Record<string, string> = type === 'tproxy' ? {
      ...listenerChanges(section, values.listener),
      network: values.network,
      ...udpNatOptions(values.udpNat, udpNatValues(section)),
    } : {
      listen: values.listener.listen.trim(),
      listen_port: values.listener.listen_port.trim(),
      username: values.username.trim(),
      password: values.username.trim() ? values.password : '',
    }
    return applying('hako', () => writeSection('hako', section, 'inbound', {
      ...(!section && { type, enabled: '0' }),
      tag: values.tag.trim(),
      ...fields,
    }, `${type}_${Date.now()}`))
  }
  if (!section) throw new Error('请编辑内置 TUN')
  const excluded = items(values.routeExcludeAddress)
  const changed = JSON.stringify(excluded) !== JSON.stringify(list(section.route_exclude_address))
  return applying('hako', () => writeSection('hako', section, 'inbound', {
    ...(changed && { route_exclude_address: excluded }),
    interface_name: values.tunName.trim(),
    address: items(values.tunAddress),
    mtu: values.tunMtu.trim(),
    exclude_mptcp: values.tunExcludeMptcp ? '1' : '',
    strict_route: values.tunStrictRoute ? '1' : '',
    multi_queue: values.tunMultiQueue ? '1' : '',
    route_address: items(values.tunRouteAddress),
    route_address_set: values.tunRouteSets,
    route_exclude_address_set: values.tunBypassSets,
    include_interface: values.tunIncludeInterface,
    exclude_interface: values.tunExcludeInterface,
    include_mac_address: macList(values.tunIncludeMac),
    exclude_mac_address: macList(values.tunExcludeMac),
    ...udpNatOptions(values.udpNat),
  }))
}

export async function setInboundEnabled(device: Device, section: Inbound, on: boolean) {
  if (!editableInbound(section)) throw new Error('该入站由 Hako 管理')
  if (on) validate(device, section, inboundValues(device, section))
  await applying('hako', () => setOptions('hako', section['.name'], { enabled: on ? '1' : '0' }))
}

export async function deleteInbound(section: Inbound) {
  if (!editableInbound(section) || section.type === 'tun') throw new Error('内置入站不可删除')
  await ensureUnused(section)
  await applying('hako', () => deleteSection('hako', section['.name']))
}
