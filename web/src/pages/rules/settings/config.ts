import type { OutboundReference } from '@/sing-box/shared/dial'
import { isObject, type ClientOptions } from '@/lib/client-fields'
import { first, list, singletonEdit } from '@/lib/config'
import { applyEdits } from '@/api/config'
import type { Profile } from '@/lib/profile'
import { routingMarkError } from '@/lib/socket'
import type { ConfigValues } from '@/sing-box/config'

export type RouteAdvancedValues = {
  autoDetectInterface: boolean
  defaultInterface: string
  defaultMark: string
  findProcess: boolean
  findNeighbor: boolean
  leaseFiles: string[]
}

export function routeAdvancedErrors(values: RouteAdvancedValues) {
  const errors: Record<string, string> = {}
  const markError = routingMarkError(values.defaultMark)
  if (markError) errors.defaultMark = markError
  if (values.leaseFiles.some(row => row.trim() && !row.trim().startsWith('/'))) {
    errors.leaseFiles = '请每行填写一个绝对路径'
  }
  return errors
}

export type RouteValues = RouteAdvancedValues & {
  final: OutboundReference
  httpClient: string
  domainResolver: string
  resolverFields: ClientOptions
}

export function routeValues(profile: Profile): RouteValues {
  const v = first(profile, 'route')?.value
  const resolver = v?.default_domain_resolver
  const { server, ...resolverFields } = isObject(resolver) ? resolver : { server: resolver }
  return {
    final: v?.final ?? '',
    autoDetectInterface: v?.auto_detect_interface ?? false,
    defaultInterface: v?.default_interface ?? '',
    defaultMark: String(v?.default_mark ?? ''),
    findProcess: !!v?.find_process,
    findNeighbor: !!v?.find_neighbor,
    leaseFiles: list(v?.dhcp_lease_files),
    httpClient: v?.default_http_client ?? '',
    domainResolver: server ?? '',
    resolverFields,
  }
}

function routeSettingsOptions(v: RouteValues): ConfigValues['route'] {
  const resolver = { ...v.resolverFields }
  if (!resolver.disable_cache) delete resolver.disable_cache
  if (!resolver.disable_optimistic_cache) delete resolver.disable_optimistic_cache
  if (typeof resolver.timeout === 'string' && !resolver.timeout.trim()) delete resolver.timeout
  const files = v.leaseFiles.map(row => row.trim()).filter(Boolean)
  const mark = v.defaultMark.trim()
  return {
    final: v.final || undefined,
    auto_detect_interface: v.autoDetectInterface,
    default_interface: v.defaultInterface.trim() || undefined,
    default_mark: /^\d+$/.test(mark) ? Number(mark) : mark || undefined,
    find_process: v.findProcess || undefined,
    find_neighbor: v.findNeighbor || undefined,
    dhcp_lease_files: files.length ? files : undefined,
    default_http_client: v.httpClient || undefined,
    default_domain_resolver: !v.domainResolver ? undefined : Object.keys(resolver).length
      ? { ...resolver, server: v.domainResolver } : v.domainResolver,
  }
}

export function saveRoute(profile: Profile, values: RouteValues) {
  return applyEdits(profile, singletonEdit(profile, 'route', routeSettingsOptions(routeValues(profile)), routeSettingsOptions(values)))
}
