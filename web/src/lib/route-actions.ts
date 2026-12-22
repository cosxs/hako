import { resolverErrors, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import { flag, type ConfigSection } from '@/lib/config'
import { duration } from '@/lib/duration'

export const PROTOCOLS = ['http', 'tls', 'quic', 'stun', 'dns', 'bittorrent', 'dtls', 'ssh', 'rdp', 'ntp']
export const ROUTE_ACTIONS = ['route', 'bypass', 'reject', 'hijack-dns', 'route-options', 'sniff', 'resolve'] as const
export type RouteAction = typeof ROUTE_ACTIONS[number]
export type RouteActionValues = ClientOptions & {
  action: RouteAction
  outbound?: string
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
  resolve: ['server', 'strategy', 'timeout', 'disable_cache', 'disable_optimistic_cache', 'rewrite_ttl', 'client_subnet'],
}
const switches = new Set(['no_drop', 'udp_disable_domain_unmapping', 'udp_connect', 'disable_cache', 'disable_optimistic_cache'])
export const ACTION_FIELDS = new Set(Object.values(fields).flat())

export function routeAction(section: ConfigSection | null): RouteAction {
  return String(section?.action || 'route') as RouteAction
}

export function routeActionValues(section: ConfigSection | null, outbound: string): RouteActionValues {
  const action = routeAction(section)
  const result: RouteActionValues = { action }
  if (action === 'route' || action === 'bypass') result.outbound = outbound
  if (!section || !Object.hasOwn(fields, action)) return result
  for (const key of fields[action]) {
    const raw = section[key]
    if (key === 'outbound' || raw == null || raw === '') continue
    if (key === 'sniffer') result.sniffer = Array.isArray(raw) ? raw : [raw]
    else if (switches.has(key)) result[key] = flag(raw)
    else if (key === 'override_port' || key === 'rewrite_ttl') result[key] = Number(raw)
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

function activeFields(value: RouteActionValues) {
  return fields[value.action].filter((key) => {
    if (key === 'no_drop') return value.method !== 'drop'
    if (key === 'tls_fragment_fallback_delay') return value.tls_fragment === 'segment'
    if (key === 'tls_spoof_method') return !!String(value.tls_spoof ?? '').trim()
    return true
  })
}

export function routeActionErrors(value: RouteActionValues): OptionErrors {
  if (!Object.hasOwn(fields, value.action)) return { action: '请选择支持的路由动作' }
  if (value.action === 'resolve') return resolverErrors(value)
  const errors: OptionErrors = {}
  if (value.action === 'route' && !value.outbound) errors.outbound = '请选择出站'
  if (value.action === 'reject' && value.method && !['default', 'drop', 'reply'].includes(value.method)) {
    errors.method = '请选择拒绝方式'
  }
  if (value.action === 'sniff' && value.sniffer?.some((name) => !PROTOCOLS.includes(name))) {
    errors.sniffer = '请选择支持的探测器'
  }
  const keys = activeFields(value)
  for (const key of keys) {
    const text = String(value[key] ?? '').trim()
    if (!text) continue
    if (key === 'override_port' && (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 65535)) {
      errors[key] = '端口范围为 1–65535'
    }
    if ((key.endsWith('timeout') || key.endsWith('delay')) && (!duration.test(text) || text.startsWith('-'))) {
      errors[key] = '请填写带单位的时间，如 300ms 或 5s'
    }
  }
  if (value.action === 'route-options' && !keys.some((key) => {
    const raw = value[key]
    if (typeof raw === 'boolean') return raw
    const text = String(raw ?? '').trim()
    if (key.endsWith('delay') || key.endsWith('timeout')) return /[1-9]/.test(text)
    return !!text
  })) errors.action = '请至少设置一项路由参数'
  return errors
}

// A patch retains keys absent from an update. Explicitly unset every option that
// the new action no longer uses, without touching match fields or rule IDs.
export function routeActionOptions(value: RouteActionValues): Record<string, string | string[]> {
  const error = Object.values(routeActionErrors(value))[0]
  if (error) throw new Error(error)
  const result: Record<string, string | string[]> = { action: value.action === 'route' ? '' : value.action }
  for (const key of ACTION_FIELDS) result[key] = ''
  for (const key of activeFields(value)) {
    const raw = value[key]
    if (raw == null || raw === false || (key === 'method' && raw === 'default')) continue
    result[key] = Array.isArray(raw) ? raw : raw === true ? '1' : String(raw).trim()
  }
  return result
}
