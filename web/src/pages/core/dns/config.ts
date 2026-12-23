import { z } from 'zod'

import { isObject } from '@/lib/client-fields'
import { first, singletonEdit, text } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { dnsServers, domainResolverChoices } from '@/lib/dns-choices'
import { durationField, validDurationAmount } from '@/lib/duration'
import type { Profile } from '@/lib/profile'
import type { ConfigValues } from '@/sing-box/config'

const subnet = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
const DEFAULT_OPTIMISTIC_HOURS = '72'
const DEFAULT_TIMEOUT_SECONDS = '10'

export function dnsFinalChoices(profile: Profile): Record<string, string> {
  return domainResolverChoices(profile)
}

export function dnsValues(profile: Profile) {
  const dns = first(profile, 'dns')?.value
  // Older profiles may omit final. Show the actual target without silently
  // choosing a different server or persisting it on unrelated edits.
  const primary = dnsServers(profile)[0]?.value
  const optimistic = dns?.optimistic
  return {
    final: dns?.final || (primary?.type === 'fakeip' ? '' : primary?.tag ?? ''),
    strategy: dns?.strategy === 'as_is' ? '' : dns?.strategy ?? '',
    optimistic: !dns || (isObject(optimistic) ? !!optimistic.enabled : !!optimistic),
    optimistic_timeout: durationField(isObject(optimistic) ? text(optimistic.timeout) : '', 'h') || DEFAULT_OPTIMISTIC_HOURS,
    timeout: durationField(dns?.timeout, 's') || DEFAULT_TIMEOUT_SECONDS,
    reverse_mapping: !!dns?.reverse_mapping,
    client_subnet: dns?.client_subnet ?? '',
    disable_cache: !!dns?.disable_cache,
    disable_expire: !!dns?.disable_expire,
    cache_capacity: text(dns?.cache_capacity) || '0',
  }
}

export type DnsValues = ReturnType<typeof dnsValues>

export function dnsSchema(finals: Record<string, string>) {
  return z
    .object({
      final: z.string().refine(value => Object.hasOwn(finals, value) || (!value && !Object.keys(finals).length), '请选择已启用且类型不是 fakeip 的 DNS 服务器'),
      strategy: z.string(),
      optimistic: z.boolean(),
      optimistic_timeout: z.string().trim(),
      timeout: z.string().trim().refine(v => !v || validDurationAmount(v, 's'), '请填写大于 0 的秒数'),
      reverse_mapping: z.boolean(),
      client_subnet: z.string().trim().refine((v) => !v || subnet.safeParse(v).success, '请填写 IPv4、IPv6 地址或 CIDR 前缀'),
      disable_cache: z.boolean(),
      disable_expire: z.boolean(),
      cache_capacity: z.string(),
    })
    .superRefine((value, context) => {
      const fail = (path: string, message = '') => context.addIssue({ code: 'custom', path: [path], message })
      if (value.optimistic && value.optimistic_timeout && !validDurationAmount(value.optimistic_timeout, 'h')) {
        fail('optimistic_timeout', '请填写大于 0 的小时数')
      }
      const capacity = value.cache_capacity.trim()
      if (!value.optimistic && capacity && (!/^\d+$/.test(capacity) || Number(capacity) > 0xffffffff)) {
        fail('cache_capacity', '请填写 0 到 4294967295 之间的整数')
      }
    })
}

function dnsOptions(v: DnsValues, objectForm: boolean): ConfigValues['dns'] {
  const optimisticTimeout = v.optimistic_timeout.trim()
  const timeout = v.timeout.trim()
  const custom = optimisticTimeout && optimisticTimeout !== DEFAULT_OPTIMISTIC_HOURS
  return {
    final: v.final || undefined,
    strategy: v.strategy || undefined,
    optimistic: objectForm || custom
      ? { enabled: v.optimistic, timeout: custom ? optimisticTimeout + 'h' : undefined }
      : v.optimistic,
    timeout: !timeout || timeout === DEFAULT_TIMEOUT_SECONDS ? undefined : timeout + 's',
    reverse_mapping: v.reverse_mapping || undefined,
    client_subnet: v.client_subnet.trim() || undefined,
    disable_cache: !v.optimistic && v.disable_cache || undefined,
    disable_expire: !v.optimistic && v.disable_expire || undefined,
    cache_capacity: Number(v.cache_capacity) || undefined,
  }
}

export function saveDns(profile: Profile, values: DnsValues) {
  const old = dnsValues(profile)
  const objectForm = isObject(first(profile, 'dns')?.value.optimistic)
  return applyEdits(profile, singletonEdit(profile, 'dns', dnsOptions(old, objectForm), dnsOptions(values, objectForm)))
}
