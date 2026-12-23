import { useId } from 'react'

import { ChoiceSelect } from '@/components/choice-select'
import { OptionField } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { peerTags, referenceTag } from '@/lib/outbound-reference'
import type { EndpointReference } from '@/lib/policy'
import type { OutboundReference } from '@/sing-box/shared/dial'

// Ordinary selections stay strings. Only an explicit option creates an object.
export function TagOptions({ endpoints, value, onChange, field }: {
  field?: boolean
  endpoints: EndpointReference[]
  value: OutboundReference
  onChange: (value: OutboundReference) => void
}) {
  const id = useId()
  const tag = referenceTag(value)
  const endpoint = endpoints.find(item => item.value.tag === tag)
  const options = typeof value === 'string' ? { tag } : value
  const peers = endpoint && endpoint.value.type === 'wireguard' ? peerTags(endpoint) : []
  const key = endpoint?.value.type === 'tailscale' || options.exit_node ? 'exit_node' : 'peer'
  if (key === 'peer' && !peers.length && !options.peer) return null
  const change = (next: string) => onChange(next ? { ...options, [key]: next } : tag)
  const items = key === 'peer' ? Object.fromEntries(peers.map(t => [t, t])) : undefined
  if (field) return <OptionField id={id} label={key} value={options[key] ?? ''} choices={items}
    clearLabel="清空 peer" placeholder={items ? '第一个对等方' : undefined} invalid={false} onChange={v => change(String(v))} />
  return (
    <div className="mt-1.5 flex min-w-0 items-center gap-2">
      <label className="font-mono text-xs text-muted-foreground" htmlFor={id}>{key}</label>
      <div className="min-w-0 flex-1">
        {items ? (
          <ChoiceSelect id={id} items={items} value={options.peer ?? ''}
            placeholder="第一个对等方" clearLabel="清空 peer" onChange={change} />
        ) : (
          <Input id={id} className="bg-background" value={options.exit_node ?? ''} onChange={e => change(e.target.value)} />
        )}
      </div>
    </div>
  )
}
