import { z } from 'zod'

const address = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
export const validAddress = (value: string) => address.safeParse(value).success
export const validInterfaceName = (name: string) => !!name && !/[\s/]/.test(name)
export const DNS_SERVER_MAPS = ['dns_server_address', 'dns_search_domain']

export function validSearchDomain(value: string) {
  if (value === '.') return true
  const domain = value.replace(/\.$/, '')
  return domain.length <= 253 && !validAddress(domain) && domain.split('.').every((part) =>
    part.length <= 63 && /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?$/u.test(part),
  )
}

export const addressGroup = z.object({ key: z.string(), values: z.array(z.string()) })
type AddressGroup = z.infer<typeof addressGroup>

export function addressValues(rows: string[]) {
  return rows.flatMap((row) => row.split(/[\s,]+/)).filter(Boolean)
}

// The form carries each map in one JSON field. Each native entry may be a
// single string or an array, including in imported DNS rules.
export function addressGroups(raw: unknown): AddressGroup[] {
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return [] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  return Object.entries(raw).map(([key, value]) => ({
    key, values: Array.isArray(value) ? value.map(String) : [String(value ?? '')],
  }))
}

export function addressGroupError(groups: AddressGroup[], key = 'interface_address', servers?: Record<string, string>) {
  const dns = DNS_SERVER_MAPS.includes(key)
  const domain = key === 'dns_search_domain'
  const keyLabel = dns ? 'DNS 服务器' : '接口'
  if (!groups.length) return `请至少添加一个${keyLabel}`
  const taken = new Set<string>()
  for (const group of groups) {
    const name = group.key.trim()
    if (dns) {
      if (!name) return '请选择 DNS 服务器'
      if (!servers || !Object.hasOwn(servers, name)) return `DNS 服务器 ${name} 不可用或不支持 ${key}`
    } else if (!validInterfaceName(name)) return '请填写有效的接口名称'
    if (taken.has(name)) return `${keyLabel} ${name} 重复，请将值填在同一组`
    taken.add(name)
    const values = addressValues(group.values)
    if (!values.length) return `请为 ${name} 填写至少一个${domain ? '搜索域' : '地址'}`
    if (!values.every(domain ? validSearchDomain : validAddress)) {
      return `请为 ${name} 填写有效的${domain ? '搜索域' : ' IP 地址或 CIDR 前缀'}`
    }
  }
}

export function addressMap(groups: AddressGroup[]) {
  return Object.fromEntries(groups.map(({ key, values }) => [key.trim(), addressValues(values)]))
}

export function dnsMapError(rule: Record<string, unknown>, servers: Record<string, string>) {
  for (const key of DNS_SERVER_MAPS) {
    if (rule[key] == null) continue
    const error = addressGroupError(addressGroups(rule[key]), key, servers)
    if (error) return error
  }
}

export function addressSummary(raw: unknown) {
  const groups = addressGroups(raw)
  if (!groups.length) return '匹配条件配置无效'
  return groups.map(({ key, values }) => `${key} → ${values.join(', ')}`).join(' | ')
}
