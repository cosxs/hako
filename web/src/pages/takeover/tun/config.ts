import { z } from 'zod'

import { itemsOf, list } from '@/lib/config'
import { macList, normalizeMac } from '@/lib/mac-addresses'
import { label, type Profile } from '@/lib/policy'
import { inboundLabel, type Inbound } from '@/lib/takeover'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'
import type { InboundOptions } from '@/sing-box/inbound'

const isV6 = (address: string) => address.includes(':')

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

export function tunValues(section: Inbound) {
  const tun = section.value
  return {
    type: 'tun' as const,
    tag: inboundLabel(section),
    udpNat: udpNatValues(tun),
    tunName: tun.interface_name ?? '',
    tunAddress: list(tun.address),
    tunMtu: String(tun.mtu ?? ''),
    tunExcludeMptcp: tun.exclude_mptcp ?? false,
    tunStrictRoute: tun.strict_route ?? false,
    tunMultiQueue: tun.multi_queue ?? false,
    tunRouteAddress: list(tun.route_address),
    tunRouteSets: list(tun.route_address_set),
    tunBypassSets: list(tun.route_exclude_address_set),
    tunIncludeInterface: list(tun.include_interface),
    tunExcludeInterface: list(tun.exclude_interface),
    tunIncludeMac: macList(list(tun.include_mac_address)),
    tunExcludeMac: macList(list(tun.exclude_mac_address)),
    routeExcludeAddress: list(tun.route_exclude_address),
  }
}

export type TunValues = ReturnType<typeof tunValues>
export type TunErrors = Partial<Record<keyof TunValues, string>>

export function tunErrors(value: TunValues) {
  const errors: TunErrors = {}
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
  if (Object.keys(udpNatErrors(value.udpNat)).length) errors.udpNat = '请检查 UDP NAT 字段'
  return errors
}

export function tunOptions(draft: TunValues): Partial<InboundOptions> {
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
