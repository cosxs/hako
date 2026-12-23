import { queryOptions } from '@tanstack/react-query'

import { call } from '@/api/ubus'

export function normalizeMac(input: string): string | undefined {
  const mac = input.trim().toLowerCase()
  if (!/^(?:[0-9a-f]{12}|(?:[0-9a-f]{2}:){5}[0-9a-f]{2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4})$/.test(mac)) return
  return mac.replace(/[:.-]/g, '').match(/../g)!.join(':')
}

// Keep unknown or malformed saved entries visible so the user can remove them.
export function macList(values: string[]) {
  return [...new Set(values.map((item) => normalizeMac(item) ?? item.trim()).filter(Boolean))]
}

type HostHint = { name?: string; ipaddrs?: string[]; ip6addrs?: string[] }
export type MacDevice = { mac: string; name?: string; addresses: string[] }

// LuCI joins static hosts, DHCP leases and IPv4/IPv6 neighbours into host
// hints. The result also contains the router and its upstream gateways.
export const macDevicesQuery = queryOptions({
  queryKey: ['hako', 'mac-devices'],
  staleTime: 15_000,
  retry: false,
  queryFn: async ({ signal }): Promise<MacDevice[]> => {
    const [hints, local, network] = await Promise.all([
      call<Record<string, HostHint>>('luci-rpc', 'getHostHints', {}, { signal }),
      call<Record<string, { mac?: string }>>('luci-rpc', 'getNetworkDevices', {}, { signal }).catch(() => ({})),
      call<{ interface?: { route?: { mask: number; nexthop?: string }[] }[] }>('network.interface', 'dump', {}, { signal }).catch(() => ({ interface: [] })),
    ])
    const own = new Set(Object.values(local).map((device) => normalizeMac(device.mac ?? '')))
    const gateways = new Set(network.interface?.flatMap((item) =>
      item.route?.filter((route) => route.mask === 0).map((route) => route.nexthop) ?? []))
    const devices = new Map<string, MacDevice>()
    for (const [key, hint] of Object.entries(hints)) {
      const mac = normalizeMac(key)
      if (!mac || own.has(mac) || mac === '00:00:00:00:00:00' || mac === 'ff:ff:ff:ff:ff:ff') continue
      const addresses = [...(hint.ipaddrs ?? []), ...(hint.ip6addrs ?? [])]
      if (addresses.some((ip) => gateways.has(ip))) continue
      devices.set(mac, { mac, name: hint.name && hint.name !== '*' ? hint.name : undefined, addresses })
    }
    return [...devices.values()]
  },
})
