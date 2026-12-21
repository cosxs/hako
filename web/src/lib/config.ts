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
type Edit = { action: 'set' | 'add' | 'delete'; id: string; kind?: string; values?: Values }
  | { action: 'order'; sections: string[] }

export function flag(value: string | string[] | undefined) {
  return ['1', 'true', 'yes', 'on'].includes(typeof value === 'string' ? value : '')
}

export async function getConfig(config: string): Promise<ConfigSection[]> {
  if (config === 'network') {
    const result = await call<{ values: Record<string, ConfigSection> }>('uci', 'get', { config })
    return Object.values(result.values).sort((a, b) => a['.index'] - b['.index'])
  }
  const reply = await call<{ sections?: ConfigSection[]; error?: string }>('luci.hako', 'config_read', { config })
  if (!reply.sections) throw new Error(reply.error || '无法读取配置')
  return reply.sections
}

export async function getSection(config: string, section: string) {
  const entry = (await getConfig(config)).find(s => s['.name'] === section)
  if (!entry) throw new Error('找不到配置项')
  return entry
}

let batch: { config: string; ops: Edit[] } | null = null
let sequence = 0

function stage(config: string, op: Edit) {
  if (!batch || (config !== batch.config && config !== 'hako')) throw new Error('配置文件已变化，请刷新')
  batch.ops.push(op)
}

export async function setOptions(config: string, id: string, values: Values) {
  stage(config, { action: 'set', id, values })
}

export async function addSection(config: string, kind: string, values: Values = {}, name?: string) {
  const id = name || `${kind}_${Date.now()}_${++sequence}`
  stage(config, { action: 'add', kind, id, values })
  return id
}

export async function deleteSection(config: string, id: string) {
  stage(config, { action: 'delete', id })
}

export async function deleteOptions(config: string, id: string, options: string[]) {
  return setOptions(config, id, Object.fromEntries(options.map(key => [key, ''])))
}

export async function order(config: string, sections: string[]) {
  stage(config, { action: 'order', sections })
}

export async function writeSection(config: string, section: ConfigSection | null, kind: string, values: Values, name?: string) {
  if (!section) return addSection(config, kind, values, name)
  await setOptions(config, section['.name'], values)
  return section['.name']
}

export async function applying(config: string, change: () => Promise<unknown>) {
  if (batch) throw new Error('正在保存另一项修改，请稍后重试')
  const ops: Edit[] = []
  batch = { config, ops }
  try {
    await change()
    if (!ops.length) return
    const reply = await call<{result: boolean; error?: string}>('luci.hako', 'config_write', {
      action: 'edit', name: config === 'hako' ? '' : config.slice('profile:'.length), data: JSON.stringify({ ops }),
    })
    if (!reply.result) throw new Error(reply.error || '保存配置失败')
  } finally {
    batch = null
  }
}
