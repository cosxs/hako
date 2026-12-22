import type { ListenOptions } from '@/sing-box/shared/listen'
import type { UdpNatOptions } from '@/sing-box/shared/udp-nat'

export type AuthUser = { username: string; password: string }

export type MixedInbound = ListenOptions & {
  type: 'mixed'
  tag?: string
  users?: AuthUser[]
  tls?: Record<string, unknown>
  set_system_proxy?: boolean
}

export type TProxyInbound = ListenOptions & Omit<UdpNatOptions, 'udp_timeout'> & {
  type: 'tproxy'
  tag?: string
  network?: string | string[]
}

export type TunInbound = UdpNatOptions & {
  type: 'tun'
  tag?: string
  interface_name?: string
  address?: string | string[]
  mtu?: number
  dns_mode?: string
  auto_route?: boolean
  auto_redirect?: boolean
  exclude_mptcp?: boolean
  strict_route?: boolean
  multi_queue?: boolean
  route_address?: string | string[]
  route_address_set?: string | string[]
  route_exclude_address?: string | string[]
  route_exclude_address_set?: string | string[]
  include_interface?: string | string[]
  exclude_interface?: string | string[]
  include_mac_address?: string | string[]
  exclude_mac_address?: string | string[]
}

// The list may also contain imported protocols without a visual editor.
export type InboundOptions = { type: string }
  & Omit<MixedInbound, 'type'> & Omit<TProxyInbound, 'type'> & Omit<TunInbound, 'type'>
