// Values that can be expressed as a single entry should keep their original
// scalar/list representation until that field is actually edited.
export type Listable<T> = T | T[]
export type Headers = Record<string, Listable<string>>
export type Resolver = string | ({ server: string } & Record<string, unknown>)
export type DialOptions = {
  detour?: string
  domain_resolver?: Resolver
  bind_interface?: string
  inet4_bind_address?: string
  inet6_bind_address?: string
  routing_mark?: number | string
  netns?: string
  bind_address_no_port?: boolean
  reuse_addr?: boolean
  connect_timeout?: string
  tcp_fast_open?: boolean
  tcp_multi_path?: boolean
  disable_tcp_keep_alive?: boolean
  tcp_keep_alive?: string
  tcp_keep_alive_interval?: string
  udp_fragment?: boolean
}
