export type ListenOptions = {
  listen?: string
  listen_port?: number
  bind_interface?: string
  routing_mark?: number | string
  reuse_addr?: boolean
  netns?: string
  tcp_fast_open?: boolean
  tcp_multi_path?: boolean
  disable_tcp_keep_alive?: boolean
  tcp_keep_alive?: string
  tcp_keep_alive_interval?: string
  udp_fragment?: boolean
  udp_timeout?: string | number
  detour?: string
}
