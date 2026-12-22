import { duration } from '@/lib/duration'
import type { SocketOptions } from '@/sing-box/shared/socket'

export function routingMarkError(input: string) {
  const mark = input.trim()
  if (mark && (!/^(?:\d+|0x[\da-f]+)$/i.test(mark) || Number(mark) > 0xffffffff)) {
    return '请填写 32 位无符号整数，支持十六进制'
  }
}

export function socketErrors(values: Record<string, unknown>, timePattern = duration) {
  const errors: Partial<Record<keyof SocketOptions, string>> = {}
  const markError = routingMarkError(String(values.routing_mark ?? ''))
  if (markError) errors.routing_mark = markError
  for (const key of ['tcp_keep_alive', 'tcp_keep_alive_interval'] as const) {
    const value = String(values[key] ?? '').trim()
    if (value && !timePattern.test(value)) errors[key] = '请填写带单位的时间，如 30s 或 5m'
  }
  return errors
}
