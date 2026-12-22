import { call } from '@/lib/ubus'

// Only a form view. The server patches the original JSON and extension
// records in one transaction. No profile is serialized to a UCI package.
export type ConfigSection = Record<string, string | string[]> & {
  '.name': string
  '.type': string
  '.anonymous': boolean
  '.index': number
}

type Values = Record<string, string | string[]>
export type ConfigEdit =
  | { action: 'add'; id: string; kind: string; values: Values }
  | { action: 'set'; id: string; values: Values }
  | { action: 'delete'; id: string }
  | { action: 'order'; sections: string[] }

export function text(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

export function list(value: string | string[] | undefined) {
  return Array.isArray(value) ? value : value ? [value] : []
}

export function flag(value: string | string[] | undefined) {
  return ['1', 'true', 'yes', 'on'].includes(typeof value === 'string' ? value : '')
}

export async function getConfig(config: string): Promise<ConfigSection[]> {
  const reply = await call<{ sections?: ConfigSection[]; error?: string }>('luci.hako', 'config_read', { config })
  if (!reply.sections) throw new Error(reply.error || '无法读取配置')
  return reply.sections
}

export async function getSection(config: string, section: string) {
  const entry = (await getConfig(config)).find(s => s['.name'] === section)
  if (!entry) throw new Error('找不到配置项')
  return entry
}

// Construct edits locally. The only side effect is the final RPC.
let sequence = 0

export function setOptions(id: string, values: Values) {
  return { action: 'set', id, values } as const
}

export function addSection(kind: string, values: Values, id = `${kind}_${Date.now()}_${++sequence}`) {
  return { action: 'add', kind, id, values } as const
}

export function writeSection(section: ConfigSection | null, kind: string, values: Values, name?: string) {
  return section ? setOptions(section['.name'], values) : addSection(kind, values, name)
}

export function deleteSection(section: ConfigSection) {
  return { action: 'delete', id: section['.name'] } as const
}

// Keep double-submit protection without sharing the list of pending edits.
let saving = false

export async function applyEdits(config: string, edits: ConfigEdit | ConfigEdit[]) {
  const ops = Array.isArray(edits) ? edits : [edits]
  if (!ops.length) return
  if (saving) throw new Error('正在保存另一项修改，请稍后重试')
  // An empty name targets the active profile on the router. Only device edits
  // may omit the target, even if a profile identifier was lost while editing.
  const name = config === 'hako' ? '' : /^profile:([a-z0-9_]+)$/.exec(config)?.[1]
  if (name === undefined) throw new Error('配置文件已变化，请刷新')
  saving = true
  try {
    const reply = await call<{ result: boolean; error?: string }>('luci.hako', 'config_write', {
      action: 'edit', name, data: JSON.stringify({ ops }),
    })
    if (!reply.result) throw new Error(reply.error || '保存配置失败')
  } finally {
    saving = false
  }
}
