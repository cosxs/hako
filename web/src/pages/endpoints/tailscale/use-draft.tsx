import { useState } from 'react'

import type { EndpointContext, EndpointDraft } from '@/pages/endpoints/config'
import { tailscaleErrors, tailscaleOptions, tailscaleTabs, tailscaleValues, type TailscaleTab } from '@/pages/endpoints/tailscale/config'
import { TailscaleFields } from '@/pages/endpoints/tailscale/fields'

export function useTailscaleDraft({ profile, id, section, subscribed }: EndpointContext): EndpointDraft {
  const [initial] = useState(() => tailscaleValues(profile, id, section?.value.type === 'tailscale' ? section : null))
  const [value, setValue] = useState(initial)
  return {
    tabs: tailscaleTabs,
    typeWidth: 'w-full @min-[24rem]:w-[calc(100%-9rem)]',
    tag: value.tag,
    setTag: tag => setValue({ ...value, tag }),
    dial: value.dial,
    setDial: dial => setValue({ ...value, dial }),
    validate: () => tailscaleErrors(profile, section, value, subscribed),
    options: () => ({ before: tailscaleOptions(initial, section), next: tailscaleOptions(value, section) }),
    fields: (tab, errors, typeField) => (
      <TailscaleFields profile={profile} section={section} typeField={typeField} value={value} tab={tab as TailscaleTab} errors={errors} onChange={setValue} />
    ),
  }
}
