import { z } from 'zod'

import { isObject, validateDurations, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import { duration } from '@/lib/duration'
import { socketErrors } from '@/lib/socket'
import type { DialOptions } from '@/sing-box/shared/dial'

// Only copy dial options present in the native document. Preserve false, zero
// and the original representation of domain_resolver until it is edited.
const DIAL_KEYS = [
  'detour', 'bind_interface',
  'domain_resolver', 'connect_timeout',
  'inet4_bind_address', 'inet6_bind_address',
  'routing_mark', 'netns',
  'reuse_addr', 'disable_tcp_keep_alive',
  'tcp_keep_alive', 'tcp_keep_alive_interval',
  'tcp_fast_open', 'tcp_multi_path',
  'bind_address_no_port', 'udp_fragment',
] satisfies (keyof DialOptions)[]

export function dialValues(value?: ClientOptions) {
  return Object.fromEntries(DIAL_KEYS.filter(key => value?.[key] != null).map(key => [key, value?.[key]]))
}

export function resolverTag(options: ClientOptions) {
  const resolver = options.domain_resolver
  return isObject(resolver) ? resolver.server : resolver
}

const ipv4 = z.union([z.ipv4(), z.cidrv4()])
const ipv6 = z.union([z.ipv6(), z.cidrv6()])

export function resolverErrors(resolver: ClientOptions): OptionErrors {
  const errors: OptionErrors = {}
  const timeout = String(resolver.timeout ?? '').trim()
  if (timeout && (!duration.test(timeout) || timeout.startsWith('-'))) errors.timeout = '请填写带单位的时间，如 10s 或 500ms'
  const ttl = resolver.rewrite_ttl
  if (ttl != null && (!Number.isInteger(ttl) || Number(ttl) < 0 || Number(ttl) > 0xffffffff)) {
    errors.rewrite_ttl = '请填写 32 位无符号整数'
  }
  if (resolver.client_subnet && !ipv4.safeParse(resolver.client_subnet).success && !ipv6.safeParse(resolver.client_subnet).success) {
    errors.client_subnet = '请填写 IP 地址或前缀'
  }
  return errors
}

export function dialErrors(options: ClientOptions): OptionErrors {
  const errors: OptionErrors = socketErrors(options)
  validateDurations(options, ['connect_timeout'], errors)
  if (options.inet4_bind_address && !ipv4.safeParse(options.inet4_bind_address).success) errors.inet4_bind_address = '请填写 IPv4 地址或前缀'
  if (options.inet6_bind_address && !ipv6.safeParse(options.inet6_bind_address).success) errors.inet6_bind_address = '请填写 IPv6 地址或前缀'
  const resolver = options.domain_resolver
  if (isObject(resolver)) {
    if (!resolver.server) errors.domain_resolver = '请选择 DNS 服务器'
    for (const [key, error] of Object.entries(resolverErrors(resolver))) errors[`domain_resolver.${key}`] = error
  }
  return errors
}
