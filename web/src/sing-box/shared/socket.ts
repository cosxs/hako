export type SocketOptions = {
  bind_interface?: string
  routing_mark?: number | string
  netns?: string
  reuse_addr?: boolean
  tcp_fast_open?: boolean
  tcp_multi_path?: boolean
  disable_tcp_keep_alive?: boolean
  tcp_keep_alive?: string
  tcp_keep_alive_interval?: string
  udp_fragment?: boolean
}
