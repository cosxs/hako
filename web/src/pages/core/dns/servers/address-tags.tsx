import { useQuery } from '@tanstack/react-query'

import { Badge } from '@/components/reui/badge'
import { readDnsUpstreams } from '@/api/config'
import type { ConfigValues } from '@/sing-box/config'

export function DnsAddressTags({ server }: { server: ConfigValues['dns_server'] }) {
  const local = server.type === 'local'
  const upstreams = useQuery({
    queryKey: ['hako', 'upstream-dns'],
    queryFn: ({ signal }) => readDnsUpstreams(signal),
    enabled: local,
    refetchInterval: 30_000,
    retry: false,
  })
  const addresses = local ? upstreams.data ?? []
    : server.type === 'fakeip' ? [server.inet4_range, server.inet6_range].filter(Boolean) : [server.type === 'tailscale' ? server.endpoint : server.server].filter(Boolean)

  if (!addresses.length) return local ? '系统 DNS' : '—'
  return (
    <div className="flex flex-wrap gap-1.5">
      {addresses.map(address => (
        <Badge key={address} variant="secondary" size="lg" title={local ? 'OpenWrt 上游 DNS · ' + address : address}
          className="h-auto min-h-5 max-w-full font-mono leading-4 break-all whitespace-normal">
          {address}
        </Badge>
      ))}
    </div>
  )
}
