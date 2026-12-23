import { request, save } from '@/lib/backend'
import type { ConfigValues, NativeObject } from '@/sing-box/config'

type Extra = {
  enabled: boolean
  hidden?: boolean
  builtin?: string
  members?: {
    include_other_group: string[]
    include_all_proxies: boolean
    policy_regex_filter: string
  }
  subscription?: {
    enabled: boolean
    policy_path: string
    update_interval: string
    external_policy_name_prefix: string
    user_agent: string
  }
  last_update?: string
}

export type ConfigItem<K extends string, T> = { kind: K; id: string; value: T; extra: Extra }
export type NativeSnapshot<T> = { items: T[]; revision: string }
type Kind = keyof ConfigValues
export type Item<K extends Kind = Kind> = ConfigItem<K, ConfigValues[K]>
export type Source = NativeSnapshot<Item> & {
  name: string
  mode: string
  tailscale_base: string
  inbound_tags: string[]
  subscription_endpoints: { tag: string; type: string; source: string }[]
}

type ExtraEdit = Partial<Omit<Extra, 'builtin' | 'last_update'>>
type NativeEdit<K extends string, T> = { kind: K } & (
  | { action: 'add'; id: string; value: T; extra?: ExtraEdit }
  | { action: 'set'; id: string; value?: Partial<T>; unset?: (keyof T)[]; extra?: ExtraEdit }
  | { action: 'delete'; id: string }
  | { action: 'order'; ids: string[] }
  | { action: 'restore' }
)
export type Edit = NativeEdit<Kind, NativeObject>

export function text(value: unknown) {
  return typeof value === 'number' || typeof value === 'string' ? String(value) : ''
}

export function list(value: unknown): string[] {
  if (value == null || value === '') return []
  return Array.isArray(value) ? value.map(String) : [String(value)]
}

export function itemsOf<K extends Kind>(source: Pick<Source, 'items'>, kind: K) {
  return source.items.filter((item): item is Item<K> => item.kind === kind)
}

export function first<K extends Kind>(source: Pick<Source, 'items'>, kind: K): Item<K> | null {
  return itemsOf(source, kind)[0] ?? null
}

export async function readNative<K extends string, T>(scope: K) {
  const reply = await request<NativeSnapshot<ConfigItem<K, T>>>('config_read', { scope })
  if (!Array.isArray(reply.items) || !reply.revision) throw new Error('无法读取原生配置')
  return reply
}

export async function readDnsUpstreams() {
  return (await request<{ addresses: string[] }>('upstream_dns')).addresses
}

export async function readInboundUsers(id: string) {
  return (await request<{ users: string[] }>('config_references', { inbound_id: id })).users
}

export async function readSource(profile?: string) {
  const source = await request<Source>('config_read', { scope: 'profile', profile })
  if (!source.name || !source.revision || !Array.isArray(source.items)) throw new Error('无法读取当前配置')
  return source
}

type Settings = Partial<Record<'logs' | 'router' | 'latency', Record<string, string | string[]>>>

export async function readSettings() {
  const { settings, revision } = await request<{ settings: Settings; revision: string }>('config_read', { scope: 'settings' })
  if (!settings || !revision) throw new Error('无法读取设备设置')
  return { ...settings, revision }
}

export async function writeSettings(changes: Settings, revision: string) {
  await save('config_save', { scope: 'settings', revision, changes })
}

let sequence = 0
export function newId(kind: string) {
  return `${kind}_${Date.now()}_${++sequence}`
}

export function addItem(kind: Kind, value: NativeObject, extra?: ExtraEdit, id = newId(kind)): Edit {
  return { action: 'add', kind, id, value, extra }
}

type Singleton = 'log' | 'ntp' | 'clash_api' | 'cache_file' | 'dns' | 'route'
export function singletonEdit<K extends Singleton>(source: Source, kind: K, before: ConfigValues[K], after: ConfigValues[K]): Edit {
  const item = first(source, kind)
  return item ? editItem(item, before, after) : addItem(kind, after, undefined, kind)
}

export function deleteItem({ kind, id }: Item): Edit {
  return { action: 'delete', kind, id }
}

export function setExtra({ kind, id }: Item, extra: ExtraEdit): Edit {
  return { action: 'set', kind, id, extra }
}

function object(v: unknown): v is NativeObject {
  return v != null && typeof v === 'object' && !Array.isArray(v)
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  if (!object(a) || !object(b)) return false
  return Object.keys({ ...a, ...b }).every(key => sameValue(a[key], b[key]))
}

// Compare two normalized drafts, then apply just that difference over the
// source. Unedited defaults and unknown nested fields retain their wire form.
// Arrays are deliberately replaced as units, never merged by index.
export function mergeDraft(original: NativeObject, before: NativeObject, after: NativeObject): NativeObject {
  if (before.type !== after.type) return after
  const next = { ...original }
  for (const key of Object.keys({ ...before, ...after })) {
    const was = before[key], now = after[key], saved = original[key]
    if (sameValue(was, now)) continue
    if (now === undefined) delete next[key]
    else if (object(saved) && object(was) && object(now)) next[key] = mergeDraft(saved, was, now)
    else next[key] = now
  }
  return next
}

export function nativePatch<T extends object>(before: Partial<T>, after: Partial<T>) {
  const value: Partial<T> = {}
  const unset: (keyof T)[] = []
  for (const key of Object.keys({ ...before, ...after }) as (keyof T)[]) {
    if (sameValue(before[key], after[key])) continue
    if (after[key] === undefined) unset.push(key)
    else value[key] = after[key]
  }
  return { value, unset }
}

export function patchItem(item: Item, next: NativeObject, extra?: ExtraEdit): Edit {
  return { kind: item.kind, id: item.id, action: 'set', ...nativePatch<NativeObject>(item.value, next), extra }
}

export function editItem(item: Item, before: NativeObject, after: NativeObject, extra?: ExtraEdit): Edit {
  return patchItem(item, mergeDraft(item.value, before, after), extra)
}

export function applyEdits(source: Source, edits: Edit | Edit[]) {
  const ops = (Array.isArray(edits) ? edits : [edits]).filter(op =>
    op.action !== 'set' || op.unset?.length || Object.keys(op.value ?? {}).length || Object.keys(op.extra ?? {}).length,
  )
  return applyNativeEdits(source.revision, ops, source.name)
}

export async function applyNativeEdits<K extends string, T>(revision: string, ops: NativeEdit<K, T>[], name = '') {
  if (!ops.length) return
  if (!revision) throw new Error('缺少版本信息，请刷新后重新打开')
  await save('config_save', { scope: ops[0].kind === 'inbound' ? 'inbound' : 'profile', profile: name, revision, ops })
}
