import { z } from 'zod'

const cidr4 = z.cidrv4()
// Zod accepts fractional IPv6 prefix lengths. sing-box needs an integer.
const cidr6 = z.cidrv6().regex(/\/\d+$/)

// the items of a list as saved: trimmed, the empty ones dropped
export const prefixList = (values: string[]) => values.map((value) => value.trim()).filter(Boolean)

// Interface IPs must be unique. Routes are optional and the same IP can
// appear with different prefix lengths.
export function prefixErrors(values: string[], field: 'address' | 'route_address' | 'route_exclude_address' | 'allowed_ips' = 'address'): Record<number, string> {
  const errors: Record<number, string> = {}
  const seen = new Set<string>()
  if (field === 'address' && !prefixList(values).length) return { 0: '请至少填写一个 IPv4 或 IPv6 地址及前缀长度' }
  if (field === 'allowed_ips' && !prefixList(values).length) return { 0: '请至少填写一个允许的 IP 地址段' }
  values.forEach((input, index) => {
    const value = input.trim()
    if (!value) return
    const ipv6 = value.includes(':')
    if (!(ipv6 ? cidr6 : cidr4).safeParse(value).success) {
      errors[index] = field === 'address'
        ? '请填写有效的 CIDR 地址，例如 172.19.0.1/30 或 fdfe:dcba:9876::1/126'
        : '请填写有效的目标地址段，例如 203.0.113.0/24 或 2001:db8::/32'
      return
    }
    if (field !== 'address') return
    const address = value.split('/')[0]
    const key = ipv6 ? new URL(`http://[${address}]`).hostname : address
    if (seen.has(key)) errors[index] = '该 IP 地址已填写'
    seen.add(key)
  })
  return errors
}

export function interfaceNameError(input: string) {
  const name = input.trim()
  if (new TextEncoder().encode(name).length > 15 || /[\s/:]/.test(name) || name === '.' || name === '..')
    return '接口名最多 15 字节，不能使用空白、斜杠、冒号或单独的 . 和 ..'
}
