import { z } from 'zod'

// All listeners expose the same sing-box fields, regardless of service type.
export function listenValues(fields: Record<string, unknown>) {
  const text = (name: string) => String(fields[name] ?? '')
  // API fields come from JSON; inbound rows use the form adapter's 1/0 flags.
  const enabled = (name: string) => fields[name] === true || fields[name] === '1'
  return {
    listen: text('listen') || '127.0.0.1',
    listen_port: text('listen_port'),
    bind_interface: text('bind_interface'),
    routing_mark: text('routing_mark'),
    reuse_addr: enabled('reuse_addr'),
    netns: text('netns'),
    tcp_fast_open: enabled('tcp_fast_open'),
    tcp_multi_path: enabled('tcp_multi_path'),
    disable_tcp_keep_alive: enabled('disable_tcp_keep_alive'),
    tcp_keep_alive: text('tcp_keep_alive'),
    tcp_keep_alive_interval: text('tcp_keep_alive_interval'),
    udp_fragment: enabled('udp_fragment'),
    udp_timeout: text('udp_timeout'),
    detour: text('detour'),
  }
}

export type ListenValues = ReturnType<typeof listenValues>
export type ListenErrors = Partial<Record<keyof ListenValues, string>>

const address = z.union([z.ipv4(), z.ipv6()])
const duration = /^(?:0|(?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|s|m|h|d))+)$/

export function listenErrors(values: ListenValues) {
  const errors: ListenErrors = {}
  if (!address.safeParse(values.listen.trim()).success) errors.listen = '请输入 IPv4 或 IPv6 地址'
  const port = values.listen_port.trim()
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) errors.listen_port = '端口范围为 1–65535'
  const mark = values.routing_mark.trim()
  if (mark && (!/^(?:\d+|0x[\da-f]+)$/i.test(mark) || Number(mark) > 0xffffffff)) {
    errors.routing_mark = '请填写 32 位无符号整数，支持十六进制'
  }
  for (const key of ['tcp_keep_alive', 'tcp_keep_alive_interval', 'udp_timeout'] as const) {
    const value = values[key].trim()
    if (value && !duration.test(value)) errors[key] = '请填写带单位的时间，如 5m 或 75s'
  }
  return Object.keys(errors).length ? errors : undefined
}

// Replace only the keys managed by this listener. Keep unrelated options
// from the original object, including fields a newer core might add.
export function listenOptions(values: ListenValues, original: Record<string, unknown> = {}) {
  const result = { ...original }
  for (const [key, input] of Object.entries(values)) {
    const value = typeof input === 'string' ? input.trim() : input
    if (!value) {
      delete result[key]
    } else if (key === 'listen_port' || (key === 'routing_mark' && /^\d+$/.test(String(value)))) {
      result[key] = Number(value)
    } else {
      result[key] = value
    }
  }
  return result
}
