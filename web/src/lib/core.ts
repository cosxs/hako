import { byteSize, dialValues, isObject, type ClientOptions } from '@/lib/client-fields'
import { addItem, applyEdits, editItem, first, list, sameValue, text, type Edit, type Item } from '@/lib/config'
import { listenOptions, listenValues, type ListenValues } from '@/lib/listen'
import type { Profile } from '@/lib/policy'
import type { ConfigValues } from '@/sing-box/config'

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic']

type Singleton = 'log' | 'ntp' | 'clash_api' | 'cache_file' | 'dns' | 'route'
export function singletonEdit<K extends Singleton>(profile: Profile, kind: K, before: ConfigValues[K], after: ConfigValues[K]): Edit {
  const item = first(profile, kind)
  return item ? editItem(item, before, after) : addItem(kind, after, undefined, kind)
}

export type LogValues = { disabled: boolean; level: string; timestamp: boolean }

export function logValues(profile: Profile): LogValues {
  const log = first(profile, 'log')?.value
  return { disabled: log?.disabled ?? false, level: log?.level || 'warn', timestamp: log?.timestamp ?? true }
}

export function saveLog(profile: Profile, values: LogValues) {
  return applyEdits(profile, singletonEdit(profile, 'log', logValues(profile), values))
}

export type NtpValues = {
  enabled: boolean
  server: string
  server_port: string
  interval: string
  dial: ClientOptions
}

export function ntpValues(profile: Profile): NtpValues {
  const ntp = first(profile, 'ntp')?.value
  return {
    enabled: ntp?.enabled ?? false,
    server: ntp?.server || 'time.apple.com',
    server_port: text(ntp?.server_port) || '123',
    interval: ntp?.interval || '30m',
    dial: dialValues(ntp),
  }
}

function ntpOptions(values: NtpValues): ConfigValues['ntp'] {
  return {
    ...values.dial,
    enabled: values.enabled,
    server: values.server.trim() || undefined,
    server_port: Number(values.server_port) || undefined,
    interval: values.interval.trim() || undefined,
  }
}

export function saveNtp(profile: Profile, values: NtpValues) {
  return applyEdits(profile, singletonEdit(profile, 'ntp', ntpOptions(ntpValues(profile)), ntpOptions(values)))
}

export type ServiceValues = {
  enabled: boolean
  listener: ListenValues
  secret: string
  origins: string[]
  privateNetwork: boolean
  dashboard: boolean
  dashboardPath: string
  dashboardUrl: string
  dashboardClient: string
  dashboardInterval: string
}

export function validDuration(input: string) {
  return /^(\d*|(\d+(ns|us|µs|ms|s|m|h|d))+)$/.test(input.trim())
}

export function serviceValues(item: Item<'service'> | null): ServiceValues {
  const v = item?.value
  const dashboard = isObject(v?.dashboard) ? v.dashboard : {}
  return {
    enabled: item?.extra.enabled ?? false,
    listener: listenValues(v ?? { listen_port: 9091 }),
    secret: v?.secret ?? '',
    origins: list(v?.access_control_allow_origin),
    privateNetwork: v?.access_control_allow_private_network ?? false,
    dashboard: dashboard.enabled === true,
    dashboardPath: item ? text(dashboard.path) : '/etc/hako/dashboard',
    dashboardUrl: item ? text(dashboard.download_url) : 'https://github.com/SagerNet/sing-box-dashboard/archive/refs/heads/gh-pages.zip',
    dashboardClient: text(dashboard.http_client),
    dashboardInterval: item ? text(dashboard.update_interval).replace(/^(\d+)h$/, '$1') : '24',
  }
}

function serviceOptions(v: ServiceValues): ConfigValues['service'] {
  const hours = v.dashboardInterval.trim()
  const origins = v.origins.flatMap(row => row.split(/[\s,]+/)).filter(Boolean)
  return {
    type: 'api',
    ...listenOptions(v.listener),
    secret: v.secret || undefined,
    access_control_allow_origin: origins.length ? origins : undefined,
    access_control_allow_private_network: v.privateNetwork || undefined,
    dashboard: v.dashboard ? {
      enabled: true,
      path: v.dashboardPath.trim() || undefined,
      download_url: v.dashboardUrl.trim() || undefined,
      http_client: v.dashboardClient || undefined,
      update_interval: /^\d+$/.test(hours) ? (Number(hours) ? hours + 'h' : undefined) : hours || undefined,
    } : undefined,
  }
}

export function saveService(profile: Profile, item: Item<'service'> | null, values: ServiceValues) {
  const value = serviceOptions(values)
  const extra = { enabled: values.enabled }
  const edit = item
    ? editItem(item, serviceOptions(serviceValues(item)), value, item.extra.enabled === values.enabled ? undefined : extra)
    : addItem('service', value, extra)
  return applyEdits(profile, edit)
}

export type ExperimentalValues = {
  controller: string
  secret: string
  uiPath: string
  uiUrl: string
  uiDetour: string
  origins: string[]
  privateNetwork: boolean
  cache: boolean
  cachePath: string
  cacheId: string
  storeFakeip: boolean
  storeDns: boolean
  bufferSize: string
  flushInterval: string
}

export function experimentalValues(profile: Profile): ExperimentalValues {
  const clash = first(profile, 'clash_api')?.value
  const cache = first(profile, 'cache_file')?.value
  return {
    controller: clash?.external_controller ?? '',
    secret: clash?.secret ?? '',
    uiPath: clash?.external_ui ?? '',
    uiUrl: clash?.external_ui_download_url ?? '',
    uiDetour: clash?.external_ui_download_detour ?? '',
    origins: list(clash?.access_control_allow_origin),
    privateNetwork: clash?.access_control_allow_private_network ?? false,
    cache: cache?.enabled ?? false,
    cachePath: cache?.path ?? '',
    cacheId: cache?.cache_id ?? '',
    storeFakeip: cache?.store_fakeip ?? false,
    storeDns: cache?.store_dns ?? false,
    bufferSize: text(cache?.buffer_size),
    flushInterval: cache?.flush_interval ?? '',
  }
}

function experimentalOptions(v: ExperimentalValues) {
  const origins = v.origins.map(s => s.trim()).filter(Boolean)
  return {
    clash: {
      external_controller: v.controller.trim() || undefined,
      secret: v.secret || undefined,
      external_ui: v.uiPath.trim() || undefined,
      external_ui_download_url: v.uiUrl.trim() || undefined,
      external_ui_download_detour: v.uiDetour || undefined,
      access_control_allow_origin: origins.length ? origins : undefined,
      access_control_allow_private_network: v.privateNetwork || undefined,
    },
    cache: {
      enabled: v.cache,
      path: v.cachePath.trim() || undefined,
      cache_id: v.cacheId.trim() || undefined,
      store_fakeip: v.storeFakeip,
      store_dns: v.storeDns,
      buffer_size: byteSize(v.bufferSize),
      flush_interval: v.flushInterval.trim() || undefined,
    },
  }
}

export function saveExperimental(profile: Profile, values: ExperimentalValues) {
  const old = experimentalOptions(experimentalValues(profile))
  const next = experimentalOptions(values)
  const edits: Edit[] = []
  if (!sameValue(old.clash, next.clash)) edits.push(singletonEdit(profile, 'clash_api', old.clash, next.clash))
  if (!sameValue(old.cache, next.cache)) edits.push(singletonEdit(profile, 'cache_file', old.cache, next.cache))
  return applyEdits(profile, edits)
}
