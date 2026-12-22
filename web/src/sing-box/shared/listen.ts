import type { SocketOptions } from '@/sing-box/shared/socket'

export type ListenOptions = SocketOptions & {
  listen?: string
  listen_port?: number
  udp_timeout?: string | number
  detour?: string
}
