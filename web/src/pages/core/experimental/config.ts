import { byteSize } from '@/lib/client-fields'
import { applyEdits, first, list, sameValue, singletonEdit, text, type Edit } from '@/lib/config'
import type { Profile } from '@/lib/policy'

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
