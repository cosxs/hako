import { isObject } from '@/lib/client-fields'
import { addItem, applyEdits, editItem, first, itemsOf, singletonEdit, text, type Edit } from '@/lib/config'
import { activeDnsServers } from '@/lib/dns-choices'
import { label, type Profile } from '@/lib/policy'
import type { ConfigValues } from '@/sing-box/config'

const FAKEIP_RANGES = { inet4_range: '198.18.0.0/15', inet6_range: '2001:2::/48' }
const DEFAULT_OPTIMISTIC_TIMEOUT = '3d'

export function dnsFinalChoices(profile: Profile): Record<string, string> {
  const servers = activeDnsServers(profile)
  return Object.fromEntries([
    ...(servers[0]?.value.type === 'fakeip' ? [] : [['', '第一个 DNS 服务器']]),
    ...servers.filter(s => s.value.type !== 'fakeip').map(s => [label(s), label(s)]),
  ])
}

function fakeipServer(profile: Profile) {
  return itemsOf(profile, 'dns_server').find(s => s.value.type === 'fakeip')
}

export function dnsValues(profile: Profile) {
  const dns = first(profile, 'dns')?.value
  const optimistic = dns?.optimistic
  const fake = fakeipServer(profile)
  const ranges = fake?.value ?? FAKEIP_RANGES
  return {
    final: dns?.final ?? '',
    strategy: dns?.strategy === 'as_is' ? '' : dns?.strategy ?? '',
    optimistic: !dns || (isObject(optimistic) ? !!optimistic.enabled : !!optimistic),
    optimistic_timeout: (isObject(optimistic) && text(optimistic.timeout)) || DEFAULT_OPTIMISTIC_TIMEOUT,
    timeout: dns?.timeout || '10s',
    reverse_mapping: !!dns?.reverse_mapping,
    client_subnet: dns?.client_subnet ?? '',
    disable_cache: !!dns?.disable_cache,
    disable_expire: !!dns?.disable_expire,
    cache_capacity: text(dns?.cache_capacity) || '0',
    fakeip: !!fake,
    tag: fake ? label(fake) : 'fakeip',
    inet4_range: ranges.inet4_range ?? '',
    inet6_range: ranges.inet6_range ?? '',
  }
}
export type DnsValues = ReturnType<typeof dnsValues>

function dnsOptions(v: DnsValues, objectForm: boolean): ConfigValues['dns'] {
  const optimisticTimeout = v.optimistic_timeout.trim()
  const timeout = v.timeout.trim()
  const custom = optimisticTimeout && optimisticTimeout !== DEFAULT_OPTIMISTIC_TIMEOUT
  return {
    final: v.final || undefined,
    strategy: v.strategy || undefined,
    optimistic: objectForm || (v.optimistic && custom)
      ? { enabled: v.optimistic, timeout: v.optimistic && custom ? optimisticTimeout : undefined }
      : v.optimistic,
    timeout: !timeout || timeout === '10s' ? undefined : timeout,
    reverse_mapping: v.reverse_mapping || undefined,
    client_subnet: v.client_subnet.trim() || undefined,
    disable_cache: !v.optimistic && v.disable_cache || undefined,
    disable_expire: !v.optimistic && v.disable_expire || undefined,
    cache_capacity: !v.optimistic && Number(v.cache_capacity) || undefined,
  }
}

function fakeOptions(v: DnsValues) {
  return { type: 'fakeip', tag: v.tag.trim(), inet4_range: v.inet4_range.trim() || undefined, inet6_range: v.inet6_range.trim() || undefined }
}

export function saveDns(profile: Profile, values: DnsValues) {
  const fake = fakeipServer(profile)
  const old = dnsValues(profile)
  const objectForm = isObject(first(profile, 'dns')?.value.optimistic)
  const edits: Edit[] = [singletonEdit(profile, 'dns', dnsOptions(old, objectForm), dnsOptions(values, objectForm))]
  if (values.fakeip) {
    const next = fakeOptions(values)
    edits.push(fake ? editItem(fake, fakeOptions(old), next) : addItem('dns_server', next))
  }
  return applyEdits(profile, edits)
}
