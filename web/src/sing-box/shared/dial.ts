import type { SocketOptions } from '@/sing-box/shared/socket'

// Values that can be expressed as a single entry should keep their original
// scalar/list representation until that field is actually edited.
export type Listable<T> = T | T[]
export type Headers = Record<string, Listable<string>>
export type Resolver = string | ({ server: string } & Record<string, unknown>)
export type OutboundReference = string | { tag: string; peer?: string; exit_node?: string }
export type DialOptions = SocketOptions & {
  detour?: OutboundReference
  domain_resolver?: Resolver
  inet4_bind_address?: string
  inet6_bind_address?: string
  bind_address_no_port?: boolean
  connect_timeout?: string
}
