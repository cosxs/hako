import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'

import { macList, normalizeMac } from '@/lib/mac-addresses'
import { label, type Profile } from '@/lib/policy'
import { call } from '@/lib/ubus'
import { applying, deleteSection, flag, getConfig, setOptions, writeSection, type ConfigSection } from '@/lib/config'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'

// the takeover: settings of the device in the hako package (the tun, tproxy,
// dns and mixed inbounds, and the firewall of tproxy). The DNS strategy,
// FakeIP and the DNS servers are those of each profile, under Core settings ›
// DNS

export type Device = {
  sections: ConfigSection[]
  // the interfaces of the network package the LAN may be made of
  interfaces: string[]
}

export const deviceQuery = queryOptions({
  queryKey: ['hako', 'device'],
  queryFn: async (): Promise<Device> => {
    const sections = await getConfig('hako')
    const network = await getConfig('network').catch(() => [])
    const interfaces = network.filter((section) => section['.type'] === 'interface' && section['.name'] !== 'loopback').map((section) => section['.name'])
    return { sections, interfaces }
  },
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

// Hako-managed listeners such as dns-in stay visible and read-only.
export function editableInbound(section: ConfigSection): section is Inbound {
  if (section['.type'] !== 'inbound' || flag(section.hidden) || section['.name'] === 'dns_in') return false
  return section.type === 'mixed' || ((section.type === 'tun' || section.type === 'tproxy') && section['.name'] === section.type)
}

export function inboundGroups(device: Device) {
  const rows = device.sections.filter((s) => s['.type'] === 'inbound')
  const custom = (s: ConfigSection): s is Inbound => editableInbound(s) && s.type === 'mixed'
  const rank = (s: ConfigSection) => s['.name'] === 'tun' ? 0 : s['.name'] === 'tproxy' ? 1 : 2
  return {
    builtin: rows.filter((s) => !custom(s)).sort((a, b) => rank(a) - rank(b)),
    custom: rows.filter(custom),
  }
}

export function primaryMixed(device: Device) {
  return inboundGroups(device).custom[0]
}

export const inboundEnabled = (section: ConfigSection) => section.enabled !== '0'

// sing-tun skips its output hooks if the interface selection leaves out lo.
export function routerExcluded(sections: ConfigSection[]) {
  const tun = sectionNamed(sections, 'tun')
  if (!tun || tun.enabled === '0' || flag(sectionNamed(sections, 'tproxy')?.enabled)) return false
  const included = list(tun.include_interface)
  return (included.length > 0 && !included.includes('lo')) || list(tun.exclude_interface).includes('lo')
}

function bypassAddresses(device: Device) {
  const firewall = sectionNamed(device.sections, 'firewall')
  return flag(sectionNamed(device.sections, 'tproxy')?.enabled)
    ? [...list(firewall?.bypass_address), ...list(firewall?.bypass_address6)]
    : list(sectionNamed(device.sections, 'tun')?.route_exclude_address)
}

export function inboundValues(device: Device, section: Inbound | null) {
  const at = (name: string) => sectionNamed(device.sections, name)
  const tun = at('tun')
  const firewall = at('firewall')
  const other = device.sections.filter((s) => s['.type'] === 'inbound')
  let tag = section ? label(section) : 'mixed-in'
  let listenPort = text(section?.listen_port)
  if (!section) {
    for (let i = 2; other.some((s) => label(s) === tag); i++) tag = `mixed-in-${i}`
    let port = 7890
    while (other.some((s) => Number(s.listen_port) === port)) port++
    listenPort = String(port)
  }
  return {
    tag,
    listen: text(section?.listen) || '::',
    listenPort,
    username: text(section?.username),
    password: text(section?.password),
    udpNat: udpNatValues(section),
    ipv6: firewall?.ipv6 === '1',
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
    lan: list(firewall?.interface),
    routeExcludeAddress: bypassAddresses(device),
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

export const validPort = (input: string) => /^\d+$/.test(input.trim()) && Number(input) >= 1 && Number(input) <= 65535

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
export type InboundErrors = Partial<Record<keyof InboundValues, string>>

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
  const type = section?.type ?? 'mixed'
  const errors: InboundErrors = {}
  const others = device.sections.filter((s) => s['.type'] === 'inbound' && s['.name'] !== section?.['.name'])
  if (type === 'mixed') {
    const tag = value.tag.trim()
    if (!tag || /[\r\n]/.test(tag)) errors.tag = '请填写入站标签'
    else if (others.some((s) => label(s) === tag)) errors.tag = '入站标签已被使用'
    if (value.username.trim() && !value.password) errors.password = '请填写密码'
  }
  if (type !== 'tun') {
    const listen = value.listen.trim()
    if (type === 'mixed' && !listenIp.safeParse(listen).success) errors.listen = '请填写 IPv4 或 IPv6 地址'
    if (!validPort(value.listenPort)) errors.listenPort = '端口范围为 1–65535'
    else if (!errors.listen) {
      const conflict = others.find((s) => Number(s.listen_port) === Number(value.listenPort)
        && (s.enabled !== '0' || !section) && overlapping(listen, text(s.listen) || '::'))
      if (conflict) errors.listenPort = `监听端口与 ${label(conflict)} 冲突`
    }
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
  }
  if (type === 'tproxy' && !value.lan.length) errors.lan = '请选择局域网接口'
  if (type !== 'mixed') {
    for (const [key, field] of [['tunAddress', 'address'], ['tunRouteAddress', 'route_address'], ['routeExcludeAddress', 'route_exclude_address']] as const) {
      if (type !== 'tun' && key !== 'routeExcludeAddress') continue
      const error = Object.values(tunAddressErrors(value[key], field))[0]
      if (error) errors[key] = error
    }
    if (Object.keys(udpNatErrors(value.udpNat)).length) errors.udpNat = '请检查 UDP NAT 字段'
  }
  return errors
}

function validate(device: Device, section: Inbound | null, values: InboundValues) {
  const error = Object.values(inboundErrors(device, section, values))[0]
  if (error) throw new Error(error)
}

// Inbounds are shared by all profiles. A rename or deletion must not leave
// a DNS or routing condition pointing at a missing tag.
async function ensureUnused(section: Inbound) {
  const tag = label(section)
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

// Save only this inbound. Editing a disabled TUN or TProxy never switches modes.
export async function saveInbound(device: Device, section: Inbound | null, values: InboundValues) {
  if (section && !editableInbound(section)) throw new Error('该入站由 Hako 管理')
  validate(device, section, values)
  if (!section || section.type === 'mixed') {
    if (section && label(section) !== values.tag.trim()) await ensureUnused(section)
    const name = sectionNamed(device.sections, 'mixed') ? `mixed_${Date.now()}` : 'mixed'
    return applying('hako', () => writeSection('hako', section, 'inbound', {
      ...(!section && { type: 'mixed', enabled: '0' }),
      tag: values.tag.trim(),
      listen: values.listen.trim(),
      listen_port: values.listenPort.trim(),
      username: values.username.trim(),
      password: values.username.trim() ? values.password : '',
    }, name))
  }

  const at = (name: string) => sectionNamed(device.sections, name)
  const excluded = items(values.routeExcludeAddress)
  const changed = JSON.stringify(excluded) !== JSON.stringify(bypassAddresses(device))
  const tun = section.type === 'tun'
  await applying('hako', async () => {
    if (tun || changed) await writeSection('hako', at('tun'), 'inbound', {
      ...(changed && { route_exclude_address: excluded }),
      ...(tun && {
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
      }),
    })
    if (!tun) await writeSection('hako', section, 'inbound', {
      listen_port: values.listenPort.trim(),
      ...udpNatOptions(values.udpNat),
    })
    if (!tun || changed) await writeSection('hako', at('firewall'), 'hako', {
      ...(!tun && { ipv6: values.ipv6 ? '1' : '0', interface: values.lan }),
      ...(changed && {
        bypass_address: excluded.filter((address) => !isV6(address)),
        bypass_address6: excluded.filter(isV6),
      }),
    })
  })
}

export async function setInboundEnabled(device: Device, section: Inbound, on: boolean) {
  if (!editableInbound(section)) throw new Error('该入站由 Hako 管理')
  if (on) validate(device, section, inboundValues(device, section))
  if (!on && section.type !== 'mixed') throw new Error('请启用另一种接管方式')
  await applying('hako', async () => {
    if (section.type !== 'mixed') {
      const other = section.type === 'tun' ? 'tproxy' : 'tun'
      if (sectionNamed(device.sections, other)) await setOptions('hako', other, { enabled: '0' })
      const dns = sectionNamed(device.sections, 'dns_in')
      if (dns?.enabled === '0') await setOptions('hako', 'dns_in', { enabled: '1' })
    }
    await setOptions('hako', section['.name'], { enabled: on ? '1' : '0' })
  })
}

export async function deleteInbound(section: Inbound) {
  if (!editableInbound(section) || section.type !== 'mixed') throw new Error('内置入站不可删除')
  await ensureUnused(section)
  await applying('hako', () => deleteSection('hako', section['.name']))
}
