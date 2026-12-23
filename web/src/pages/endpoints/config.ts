import type { ReactNode } from 'react'

import type { ClientOptions, OptionErrors } from '@/lib/client-fields'
import { addItem, editItem } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { tagError } from '@/lib/outbounds'
import { label, type EndpointItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import type { Endpoint } from '@/sing-box/config'

export type EndpointContext = {
  profile: Profile
  section: EndpointItem | null
  id: string
  subscribed?: ReadonlySet<string>
}

export type TabErrors<T extends string> = Record<T, OptionErrors>

export type EndpointDraft = {
  tabs: Record<string, string>
  typeWidth: string
  tag: string
  setTag: (tag: string) => void
  dial: ClientOptions
  setDial: (value: ClientOptions) => void
  busy?: boolean
  validate: () => TabErrors<string>
  options: () => { before: Endpoint; next: Endpoint }
  fields: (tab: string, errors: OptionErrors, typeField: ReactNode) => ReactNode
}

export function validInteger(input: string, max: number) {
  const value = input.trim()
  return !value || (/^\d+$/.test(value) && Number(value) <= max)
}

export function saveEndpoint({ profile, section, id }: EndpointContext, before: Endpoint, next: Endpoint) {
  if (section && (section.id !== id || section.value.type !== next.type))
    throw new Error('端点已发生变化，请重新打开')
  return applyEdits(profile, section
    ? editItem(section, before, next)
    : addItem('endpoint', next, undefined, id))
}

export function endpointTagError(profile: Profile, section: EndpointItem | null, input: string, subscribed?: ReadonlySet<string>) {
  const tag = input.trim()
  if (!tag || /[\r\n]/.test(tag)) return '请填写端点标签'
  if (tag === 'dns-in' || profile.inbound_tags?.includes(tag)) return '端点标签已被入站使用'
  return tagError(tag, profile.destinations.filter(other => other.id !== section?.id).map(label), subscribed)
}
