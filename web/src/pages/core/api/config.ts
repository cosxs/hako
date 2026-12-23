import { isObject } from '@/lib/client-fields'
import { addItem, deleteItem, editItem, list, text, type Item } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { durationField, hoursOption } from '@/lib/duration'
import { listenErrors, listenOptions, listenValues, type ListenValues } from '@/lib/listen'
import type { Profile } from '@/lib/profile'
import type { ConfigValues } from '@/sing-box/config'

export type ServiceValues = {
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

export function emptyListener(listener: ListenValues) {
  return !listener.listen.trim() && !listener.listen_port.trim()
}

export function serviceListenErrors(listener: ListenValues) {
  if (emptyListener(listener)) return {}
  const errors = listenErrors(listener)
  if (!listener.listen.trim()) errors.listen = '请填写监听地址'
  if (!listener.listen_port.trim()) errors.listen_port = '请填写监听端口'
  return errors
}

export function serviceValues(item: Item<'service'> | null): ServiceValues {
  const v = item?.value
  const dashboard = isObject(v?.dashboard) ? v.dashboard : {}
  return {
    listener: listenValues(v ?? {}),
    secret: v?.secret ?? '',
    origins: list(v?.access_control_allow_origin),
    privateNetwork: v?.access_control_allow_private_network ?? false,
    dashboard: dashboard.enabled === true,
    dashboardPath: text(dashboard.path),
    dashboardUrl: text(dashboard.download_url),
    dashboardClient: text(dashboard.http_client),
    dashboardInterval: durationField(text(dashboard.update_interval), 'h'),
  }
}

function serviceOptions(v: ServiceValues): ConfigValues['service'] {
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
      update_interval: hoursOption(v.dashboardInterval),
    } : undefined,
  }
}

export async function saveService(profile: Profile, item: Item<'service'> | null, values: ServiceValues) {
  if (emptyListener(values.listener)) return
  const error = Object.values(serviceListenErrors(values.listener))[0]
  if (error) throw new Error(error)
  const value = serviceOptions(values)
  // Clear a legacy disable flag only when the user explicitly saves a listener.
  const extra = item?.extra.enabled === false ? { enabled: true } : undefined
  const edit = item
    ? editItem(item, serviceOptions(serviceValues(item)), value, extra)
    : addItem('service', value, undefined, 'service')
  return applyEdits(profile, edit)
}

export function deleteService(profile: Profile, item: Item<'service'>) {
  return applyEdits(profile, deleteItem(item))
}
