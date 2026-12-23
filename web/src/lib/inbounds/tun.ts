import { itemsOf, list } from '@/lib/config'
import { interfaceNameError, prefixErrors, prefixList } from '@/lib/ip-prefix'
import { macList, normalizeMac } from '@/lib/mac-addresses'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { inboundLabel, type Inbound } from '@/lib/inbounds/device'
import { udpNatErrors, udpNatOptions, udpNatValues } from '@/lib/udp-nat'
import type { InboundOptions } from '@/sing-box/inbound'

export function ruleSetChoices(profile: Profile): Record<string, string> {
  return Object.fromEntries(itemsOf(profile, 'rule_set').map((section) => [label(section), label(section)]))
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
  const name = interfaceNameError(value.tunName)
  if (name) errors.tunName = name
  if (value.tunMtu.trim() && !(/^\d+$/.test(value.tunMtu.trim()) && Number(value.tunMtu) >= 1280 && Number(value.tunMtu) <= 65535))
    errors.tunMtu = '请填写 1280 到 65535 之间的整数，或留空'
  if (value.tunIncludeInterface.length && value.tunExcludeInterface.length)
    errors.tunExcludeInterface = '请清空其中一个接口列表'
  if (value.tunIncludeMac.length && value.tunExcludeMac.length)
    errors.tunExcludeMac = '请清空其中一个 MAC 地址列表'
  for (const key of ['tunIncludeMac', 'tunExcludeMac'] as const)
    if (value[key].some((item) => !normalizeMac(item))) errors[key] = '请移除无效的 MAC 地址'
  for (const [key, field] of [['tunAddress', 'address'], ['tunRouteAddress', 'route_address'], ['routeExcludeAddress', 'route_exclude_address']] as const) {
    const error = Object.values(prefixErrors(value[key], field))[0]
    if (error) errors[key] = error
  }
  if (Object.keys(udpNatErrors(value.udpNat)).length) errors.udpNat = '请检查 UDP NAT 字段'
  return errors
}

export function tunOptions(draft: TunValues): Partial<InboundOptions> {
  return {
    interface_name: draft.tunName.trim() || undefined,
    address: prefixList(draft.tunAddress),
    mtu: Number(draft.tunMtu) || undefined,
    exclude_mptcp: draft.tunExcludeMptcp || undefined,
    strict_route: draft.tunStrictRoute || undefined,
    multi_queue: draft.tunMultiQueue || undefined,
    route_address: prefixList(draft.tunRouteAddress),
    route_exclude_address: prefixList(draft.routeExcludeAddress),
    route_address_set: draft.tunRouteSets,
    route_exclude_address_set: draft.tunBypassSets,
    include_interface: draft.tunIncludeInterface,
    exclude_interface: draft.tunExcludeInterface,
    include_mac_address: macList(draft.tunIncludeMac),
    exclude_mac_address: macList(draft.tunExcludeMac),
    ...udpNatOptions(draft.udpNat),
  }
}
