import { useMemo } from 'react'

import type { OutboundReference } from '@/sing-box/shared/dial'
import { TagOptions } from '@/components/tag-options'
import { referenceTag } from '@/lib/outbound-reference'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Profile } from '@/lib/profile'
import { implicitFinalLabel, outboundChoices } from '@/pages/rules/choices'

// the outbound of a rule: DIRECT first, then the nodes, then policy groups
export function OutboundSelect({
  id,
  profile,
  target,
  value,
  invalid,
  onChange,
}: {
  id: string
  profile: Profile
  target: 'final' | 'route' | 'bypass'
  value: OutboundReference
  invalid?: boolean
  onChange: (value: OutboundReference) => void
}) {
  const state = profile.groups
  const { choices, items } = useMemo(() => {
    const choices = outboundChoices(profile, state, target === 'bypass')
    return { choices, items: Object.fromEntries(choices.flatMap(group => group.items)) }
  }, [profile, state, target])
  const tag = referenceTag(value)
  const placeholder = tag || (target === 'final' ? implicitFinalLabel(profile, state) : undefined)
  return (
    <>
      <Select
        items={items}
        disabled={!choices.length}
        value={Object.hasOwn(items, tag) ? tag : null}
        onValueChange={(next) => { if (next != null) onChange(next) }}
      >
        <SelectTrigger id={id} aria-invalid={invalid} className="w-full bg-background">
          <SelectValue className="min-w-0 truncate" placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {choices.map((group, index) => (
            <SelectGroup key={group.title || index}>
              {index > 0 && <SelectSeparator />}
              {group.title && <SelectLabel>{group.title}</SelectLabel>}
              {group.items.map(([item, text]) => (
                <SelectItem key={item} value={item}>
                  {text}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      <TagOptions endpoints={profile.endpointRefs} value={value} onChange={onChange} />
    </>
  )
}
