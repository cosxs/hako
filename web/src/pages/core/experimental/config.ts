import { z } from 'zod'

import type { OutboundReference } from '@/sing-box/shared/dial'
import { byteSize } from '@/lib/client-fields'
import { first, list, sameValue, singletonEdit, text, type Edit } from '@/lib/config'
import { applyEdits } from '@/api/config'
import type { Profile } from '@/lib/profile'

const DEFAULT_CONTROLLER = '127.0.0.1:9090'
const ipv4 = z.ipv4()
const ipv6 = z.ipv6()
const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export function controllerError(input: string) {
  const address = input.trim()
  if (!address) return '请填写 Clash API 监听地址'
  const colon = address.lastIndexOf(':')
  if (colon < 1) return '请填写地址和端口，如 127.0.0.1:9090'
  const host = address.slice(0, colon)
  const port = address.slice(colon + 1)
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return '端口范围为 1–65535'
  if (host.includes(':') || host.startsWith('[')) {
    if (!host.startsWith('[') || !host.endsWith(']') || !ipv6.safeParse(host.slice(1, -1)).success)
      return '请填写有效的 IPv6 地址并加方括号，如 [::1]:9090'
  } else if (/^[\d.]+$/.test(host)) {
    if (!ipv4.safeParse(host).success) return '请填写有效的 IPv4 地址'
  } else {
    const name = host.replace(/\.$/, '')
    if (name.length > 253 || !name.split('.').every(label => hostLabel.test(label))) return '请填写有效的 IP 地址或主机名'
  }
}

export type ExperimentalValues = {
  controller: string
  secret: string
  uiPath: string
  uiUrl: string
  uiDetour: OutboundReference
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
    controller: text(clash?.external_controller).trim() || DEFAULT_CONTROLLER,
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
      external_controller: v.controller.trim(),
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

export async function saveExperimental(profile: Profile, values: ExperimentalValues) {
  const error = controllerError(values.controller)
  if (error) throw new Error(error)
  const old = experimentalOptions(experimentalValues(profile))
  // Compare against the stored address so a missing controller is repaired on save.
  old.clash.external_controller = first(profile, 'clash_api')?.value.external_controller ?? ''
  const next = experimentalOptions(values)
  if (!values.cache) next.cache = { ...old.cache, enabled: false }
  const edits: Edit[] = []
  if (!sameValue(old.clash, next.clash)) edits.push(singletonEdit(profile, 'clash_api', old.clash, next.clash))
  if (!sameValue(old.cache, next.cache)) edits.push(singletonEdit(profile, 'cache_file', old.cache, next.cache))
  return applyEdits(profile, edits)
}
