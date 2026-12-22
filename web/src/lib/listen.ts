import { z } from 'zod'

import { socketErrors } from '@/lib/socket'
import { udpTimeoutError, udpTimeoutOption } from '@/lib/udp-timeout'
import type { ListenOptions } from '@/sing-box/shared/listen'

export type TimeoutFormat = 'duration' | 'seconds'

// Listener controls edit text (including numeric inputs) and switches.
export function listenValues(fields: Record<string, unknown>) {
  return {
    listen: String(fields.listen ?? ''),
    listen_port: String(fields.listen_port ?? ''),
    detour: String(fields.detour ?? ''),
    bind_interface: String(fields.bind_interface ?? ''),
    routing_mark: String(fields.routing_mark ?? ''),
    netns: String(fields.netns ?? ''),
    reuse_addr: fields.reuse_addr === true,
    disable_tcp_keep_alive: fields.disable_tcp_keep_alive === true,
    tcp_keep_alive: String(fields.tcp_keep_alive ?? ''),
    tcp_keep_alive_interval: String(fields.tcp_keep_alive_interval ?? ''),
    tcp_fast_open: fields.tcp_fast_open === true,
    tcp_multi_path: fields.tcp_multi_path === true,
    udp_fragment: fields.udp_fragment === true,
    udp_timeout: String(fields.udp_timeout ?? ''),
  } satisfies Record<keyof ListenOptions, string | boolean>
}

export type ListenValues = ReturnType<typeof listenValues>
export type ListenErrors = Partial<Record<keyof ListenValues, string>>

const address = z.union([z.ipv4(), z.ipv6()])
const duration = /^(?:0|(?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|s|m|h|d))+)$/

export function listenErrors(values: ListenValues, timeoutFormat: TimeoutFormat = 'duration') {
  const errors: ListenErrors = {}
  if (!address.safeParse(values.listen.trim()).success) errors.listen = '请输入 IPv4 或 IPv6 地址'
  const port = values.listen_port.trim()
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) errors.listen_port = '端口范围为 1–65535'
  return { ...errors, ...advancedListenErrors(values, timeoutFormat) }
}

export function advancedListenErrors(values: ListenValues, timeoutFormat: TimeoutFormat = 'duration') {
  const errors: ListenErrors = socketErrors(values, duration)
  const timeout = values.udp_timeout.trim()
  if (timeoutFormat === 'seconds') {
    const error = udpTimeoutError(timeout)
    if (error) errors.udp_timeout = error
  } else if (timeout && !duration.test(timeout)) errors.udp_timeout = '请填写带单位的时间，如 5m 或 75s'
  return errors
}

// Project only edited listener controls. The native patch preserves other keys.
export function listenOptions(values: ListenValues, timeoutFormat: TimeoutFormat = 'duration') {
  const result: Record<string, unknown> = {}
  for (const [key, input] of Object.entries(values)) {
    const value = typeof input === 'string' ? input.trim() : input
    if (!value) continue
    if (key === 'udp_timeout' && timeoutFormat === 'seconds') {
      const timeout = udpTimeoutOption(values.udp_timeout)
      if (timeout) result[key] = timeout
    } else if (key === 'listen_port' || (key === 'routing_mark' && /^\d+$/.test(String(value)))) {
      result[key] = Number(value)
    } else {
      result[key] = value
    }
  }
  return result
}
