import { queryOptions } from '@tanstack/react-query'

import { HakoError, request, save } from '@/api/client'
import type { InboundOptions } from '@/sing-box/inbound'
import { sameValue, type DeviceSettings, type ConfigItem, type Edit, type NativeEdit, type NativeSnapshot, type Source } from '@/lib/config'
import { profileFrom } from '@/lib/profile'
import type { NativeObject } from '@/sing-box/config'

// Configuration is versioned. Background focus/reconnect must not reset a
// mounted editor. Writes invalidate the affected snapshots explicitly.
const editorOptions = {
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  staleTime: 30_000,
} as const

async function readNative<K extends string, T>(scope: K, signal?: AbortSignal) {
  const reply = await request<NativeSnapshot<ConfigItem<K, T>>>('config_read', { scope }, { signal })
  if (!Array.isArray(reply.items) || !reply.revision) throw new Error('无法读取原生配置')
  return reply
}

export async function readSource(signal?: AbortSignal) {
  const source = await request<Source>('config_read', { scope: 'profile' }, { signal })
  if (!source.name || !source.revision || !Array.isArray(source.items)) throw new Error('无法读取当前配置')
  return source
}

export const profileQuery = queryOptions({
  ...editorOptions,
  queryKey: ['hako', 'profile'],
  queryFn: async ({ signal }) => profileFrom(await readSource(signal)),
})

export const readInbounds = (signal?: AbortSignal) => readNative<'inbound', InboundOptions>('inbound', signal)

export const deviceQuery = queryOptions({
  ...editorOptions,
  queryKey: ['hako', 'device'],
  queryFn: ({ signal }) => readInbounds(signal),
})

export const settingsQuery = queryOptions({
  ...editorOptions,
  queryKey: ['hako', 'settings'],
  queryFn: ({ signal }) => readSettings(signal),
})

export async function readDnsUpstreams(signal?: AbortSignal) {
  return (await request<{ addresses: string[] }>('upstream_dns', {}, { signal })).addresses
}

export async function readInboundUsers(id: string, signal?: AbortSignal) {
  return (await request<{ users: string[] }>('config_references', { inbound_id: id }, { signal })).users
}

export type SettingsSnapshot = { settings: DeviceSettings; revision: string }

async function readSettings(signal?: AbortSignal) {
  const result = await request<SettingsSnapshot>('config_read', { scope: 'settings' }, { signal })
  if (!result.settings || !result.revision) throw new Error('无法读取设备设置')
  return result
}

// Retry only a confirmed rejection, once, after comparing the original
// snapshot with the latest one. A timeout cannot prove a rejected write.
async function commit<T extends { revision: string }>(
  base: T, params: object, refresh: () => Promise<T>, unchanged: (latest: T) => boolean,
) {
  const submit = (revision: string) => save('config_save', { ...params, revision })
  try {
    return await submit(base.revision)
  } catch (error) {
    if (!(error instanceof HakoError) || error.code !== 'revision_conflict' || !error.revision) throw error
    const latest = await refresh().catch(() => null)
    if (!latest || latest.revision === base.revision || !unchanged(latest)) throw error
    return submit(latest.revision)
  }
}

export function writeSettings(changes: DeviceSettings, base: SettingsSnapshot) {
  return commit(base, { scope: 'settings', changes }, readSettings, latest =>
    (Object.keys(changes) as (keyof DeviceSettings)[]).every(section =>
      Object.keys(changes[section] ?? {}).every(key =>
        sameValue(base.settings[section]?.[key], latest.settings[section]?.[key]))))
}

function untouched(before: unknown, latest: unknown, keys: string[]) {
  const a = before as NativeObject | undefined, b = latest as NativeObject | undefined
  return keys.every(key => sameValue(a?.[key], b?.[key]))
}

type Snapshot = NativeSnapshot<ConfigItem<string, unknown>> & { name?: string }

// Deleted/renamed items, reorders, restores and collection edits require a
// new decision. Nested values are replaced as units by the server.
function canRebase<K extends string, T>(base: Snapshot, next: Snapshot, ops: NativeEdit<K, T>[]) {
  if (base.name !== next.name) return false
  return ops.every(op => {
    if (op.action !== 'set') return false
    const find = (v: ConfigItem<string, unknown>) => v.kind === op.kind && v.id === op.id
    const a = base.items.find(find), b = next.items.find(find)
    return !!a && !!b &&
      untouched(a.value, b.value, ['type', 'tag', ...Object.keys(op.value ?? {}), ...(op.unset ?? []).map(String)]) &&
      untouched(a.extra, b.extra, Object.keys(op.extra ?? {}))
  })
}

export function applyEdits(source: Source, edits: Edit | Edit[]) {
  const ops = (Array.isArray(edits) ? edits : [edits]).filter(op =>
    op.action !== 'set' || op.unset?.length || Object.keys(op.value ?? {}).length || Object.keys(op.extra ?? {}).length,
  )
  return applyNativeEdits(source, ops)
}

export async function applyNativeEdits<K extends string, T>(base: Snapshot, ops: NativeEdit<K, T>[]) {
  if (!ops.length) return
  if (!base.revision) throw new Error('缺少版本信息，请刷新后重新打开')
  const scope = ops[0].kind === 'inbound' ? 'inbound' : 'profile'
  const refresh = async () => scope === 'inbound' ? readNative<string, unknown>('inbound') : readSource()
  return commit<Snapshot>(base, { scope, profile: base.name ?? '', ops }, refresh,
    latest => canRebase<K, T>(base, latest, ops))
}
