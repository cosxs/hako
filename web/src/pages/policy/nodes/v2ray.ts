import { headerError } from '@/lib/client-fields'
import { duration } from '@/lib/duration'
import type { NodeField } from '@/pages/policy/nodes/draft'

export const V2RAY_NODES = ['vmess', 'vless', 'trojan']

const types: [string, string][] = [
  ['', 'TCP（默认）'], ['http', 'http'], ['ws', 'ws'], ['quic', 'quic'], ['grpc', 'grpc'], ['httpupgrade', 'httpupgrade'],
]
const timeout = (value: string) => duration.test(value) && !value.startsWith('-')
const host = (value: string) => /^[^\s/]+$/.test(value)

// Keep the form, its validation and the stored options in sync. HTTP and
// HTTPUpgrade share a form field, but only HTTP accepts a list of hosts.
function field(name: string, transports: string[], kind: NodeField['kind'] = 'text', check?: NodeField['check']): NodeField {
  return {
    key: 'transport_' + name, parent: 'transport', option: name, label: name, kind, check, tab: 'transport',
    show: (values) => V2RAY_NODES.includes(String(values.type)) &&
      (!transports.length || transports.includes(String(values.transport.type))),
  }
}

export const V2RAY_FIELDS: NodeField[] = [
  { ...field('type', [], 'select', (value) => types.some(([key]) => key === value)), choices: types },
  field('host', ['http'], 'list', host),
  { ...field('host', ['httpupgrade'], 'text', host), key: 'transport_upgrade_host' },
  field('path', ['http', 'ws', 'httpupgrade']),
  field('method', ['http']),
  field('service_name', ['grpc']),
  field('headers', ['http', 'ws', 'httpupgrade'], 'list', (line) => !headerError([line])),
  field('idle_timeout', ['http', 'grpc'], 'text', timeout),
  field('ping_timeout', ['http', 'grpc'], 'text', timeout),
  field('permit_without_stream', ['grpc'], 'switch'),
  field('max_early_data', ['ws'], 'text', (value) => /^\d+$/.test(value) && Number(value) <= 0xffffffff),
  field('early_data_header_name', ['ws']),
]
