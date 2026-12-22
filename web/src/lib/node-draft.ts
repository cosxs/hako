import { isObject, type ClientOptions } from '@/lib/client-fields'
import { list, text } from '@/lib/config'

// Numbers stay editable as text until the draft is valid. Nested groups
// stay objects throughout, even when two controls share the same leaf name.
export type NodeValues = ClientOptions & {
  type: string
  tag: string
  server: string
  server_port: string
  dial: ClientOptions
  tls: ClientOptions
  multiplex: ClientOptions
  udp_over_tcp: ClientOptions
  transport: ClientOptions
  realm: ClientOptions
  obfs: ClientOptions
}
export type NodePatch = Partial<NodeValues>

export const TABS = {
  general: '基本',
  obfs: '混淆',
  realm: 'Realm',
  tls: 'TLS',
  transport: '传输层',
  multiplex: '多路复用',
  http2: 'HTTP/2',
  quic: 'QUIC',
  key: '私钥',
  advanced: '高级',
  dial: '拨号字段',
} as const

export type Tab = keyof typeof TABS

export type NodeField = {
  key: string
  option: string
  parent?: 'transport' | 'obfs' | 'realm' | 'port_mapping'
  label: string
  tab: Tab
  kind: 'text' | 'password' | 'select' | 'switch' | 'list' | 'textarea'
  show: (values: NodeValues) => boolean
  choices?: [string, string][]
  unit?: string
  duration?: 's' | 'm'
  required?: boolean | ((values: NodeValues) => boolean)
  check?: (value: string) => boolean
  initial?: string
  disabled?: (values: NodeValues) => boolean
}

export function nestedFields(value: ClientOptions, parent?: NodeField['parent']): ClientOptions {
  if (!parent) return value
  const target = parent === 'port_mapping' && isObject(value.realm) ? value.realm.port_mapping : value[parent]
  return isObject(target) ? target : {}
}

export function nodeInput(draft: NodeValues, field: NodeField) {
  const raw = nestedFields(draft, field.parent)[field.option || field.key]
  if (field.kind === 'list') return list(raw)
  if (field.kind === 'switch') return raw === true
  if (Array.isArray(raw)) return String(raw[0] ?? '')
  return raw == null ? field.initial ?? '' : text(raw)
}

export function nodePatch(draft: ClientOptions, field: NodeField, input: unknown): ClientOptions {
  const { parent } = field
  const entry = { [field.option || field.key]: input }
  if (!parent) return entry
  const group = { ...nestedFields(draft, parent), ...entry }
  if (parent === 'port_mapping') return { realm: { ...nestedFields(draft, 'realm'), port_mapping: group } }
  return { [parent]: group }
}
