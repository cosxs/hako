import type { OutboundReference } from '@/sing-box/shared/dial'
import type { ClientOptions, OptionErrors } from '@/lib/client-fields'
import { resolverErrors } from '@/lib/dial'
import { list, type Item } from '@/lib/config'
import { duration } from '@/lib/duration'

export const PROTOCOLS = ['http', 'tls', 'quic', 'stun', 'wireguard', 'tailscale-disco', 'dns', 'bittorrent', 'dtls', 'ssh', 'rdp', 'ntp']
export const ROUTE_ACTIONS = ['route', 'bypass', 'reject', 'hijack-dns', 'route-options', 'sniff', 'resolve'] as const
export const DEFAULT_NETWORK_STRATEGY = 'default'
export type RouteAction = typeof ROUTE_ACTIONS[number]
export type RouteActionValues = ClientOptions & {
  action: RouteAction
  outbound?: OutboundReference
  route_only?: boolean
  method?: string
  sniffer?: string[]
  server?: string
}

const routeOptions = [
  'override_address', 'override_port', 'network_strategy', 'fallback_delay',
  'udp_disable_domain_unmapping', 'udp_connect', 'udp_timeout',
  'tls_fragment', 'tls_fragment_fallback_delay', 'tls_spoof', 'tls_spoof_method',
]
const fields: Record<RouteAction, string[]> = {
  route: ['outbound', ...routeOptions],
  bypass: ['outbound', ...routeOptions],
  reject: ['method', 'no_drop'],
  'hijack-dns': [],
  'route-options': routeOptions,
  sniff: ['sniffer', 'timeout'],
  resolve: ['server', 'route_only', 'strategy', 'timeout', 'disable_cache', 'disable_optimistic_cache', 'rewrite_ttl', 'client_subnet'],
}
export const ACTION_FIELDS = new Set(Object.values(fields).flat())

export function routeAction(section: Item<'route_rule'> | null): RouteAction {
  return String(section?.value.action || 'route') as RouteAction
}

export function routeActionValues(section: Item<'route_rule'> | null, outbound: OutboundReference): RouteActionValues {
  const action = routeAction(section)
  const result: RouteActionValues = { action }
  if (action === 'route' || action === 'bypass') result.outbound = outbound
  if (!section || !Object.hasOwn(fields, action)) return result
  for (const key of fields[action]) {
    const raw = section.value[key]
    if (key === 'outbound' || raw == null || raw === '') continue
    if (key === 'sniffer') result.sniffer = list(raw)
    else result[key] = raw
  }
  return result
}

// Keep only options shared by the three routing actions. In particular, the
// sniff and resolve timeouts have different meanings.
export function changeRouteAction(value: RouteActionValues, action: RouteAction, defaultOutbound: string): RouteActionValues {
  if (value.action === action) return value
  const next: RouteActionValues = { action }
  if (action === 'route') next.outbound = value.outbound || defaultOutbound
  if (usesRouteOptions(action) && usesRouteOptions(value.action)) {
    for (const key of routeOptions) if (value[key] != null) next[key] = value[key]
  }
  return next
}

export function usesRouteOptions(action: RouteAction) {
  return action === 'route' || action === 'route-options' || action === 'bypass'
}

export function routeOptionDisabled(value: ClientOptions, key: string) {
  if (key === 'tls_fragment_fallback_delay') return value.tls_fragment !== 'segment'
  if (key === 'tls_spoof_method') return !String(value.tls_spoof ?? '').trim()
  return false
}

function activeFields(value: RouteActionValues) {
  return fields[value.action].filter((key) => {
    if (key === 'no_drop') return value.method !== 'drop'
    return !routeOptionDisabled(value, key)
  })
}

// Validate individual fields independently of the outer action and outbound.
export function routeParameterErrors(value: RouteActionValues): OptionErrors {
  const errors: OptionErrors = {}
  for (const key of activeFields(value)) {
    const text = String(value[key] ?? '').trim()
    if (!text) continue
    if (key === 'override_port' && (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 65535)) {
      errors[key] = '端口范围为 1–65535'
    }
    if ((key.endsWith('timeout') || key.endsWith('delay')) && (!duration.test(text) || text.startsWith('-'))) {
      errors[key] = '请填写带单位的时间，如 300ms 或 5s'
    }
  }
  return errors
}

export function routeActionErrors(value: RouteActionValues): OptionErrors {
  if (!Object.hasOwn(fields, value.action)) return { action: '请选择支持的路由动作' }
  if (value.action === 'resolve') return resolverErrors(value)
  const errors = routeParameterErrors(value)
  if (value.action === 'route' && !value.outbound) errors.outbound = '请选择出站'
  if (value.action === 'reject' && value.method && !['default', 'drop', 'reply'].includes(value.method)) {
    errors.method = '请选择拒绝方式'
  }
  if (value.action === 'sniff' && value.sniffer?.some((name) => !PROTOCOLS.includes(name))) {
    errors.sniffer = '请选择支持的探测器'
  }
  return errors
}

export function routeActionOptions(value: RouteActionValues, saved?: ClientOptions): ClientOptions {
  const result: ClientOptions = {}
  if (value.action !== 'route') result.action = value.action
  if (!Object.hasOwn(fields, value.action)) return result
  const active = activeFields(value)
  for (const key of active) {
    const raw = value[key]
    if (raw == null || raw === false || (key === 'method' && raw === 'default')) continue
    const v = typeof raw === 'string' ? raw.trim() : raw
    if (v === '' || (Array.isArray(v) && !v.length)) continue
    result[key] = key === 'override_port' || key === 'rewrite_ttl' ? Number(v) : v
  }
  // The core rejects an empty standalone action. Never add this override to route or bypass.
  if (value.action === 'route-options' && !active.some(key => {
    if (result[key] == null) return false
    return !(key.endsWith('delay') || key.endsWith('timeout')) || /[1-9]/.test(String(result[key]))
  })) result.network_strategy = DEFAULT_NETWORK_STRATEGY
  // Preserve stored dependent options when hidden, but never submit a hidden draft.
  if (saved && usesRouteOptions(value.action)) {
    for (const key of routeOptions)
      if (routeOptionDisabled(value, key) && saved[key] != null && value[key] != null) result[key] = saved[key]
  }
  return result
}
