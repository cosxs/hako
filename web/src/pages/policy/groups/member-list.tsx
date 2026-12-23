import { GripVerticalIcon, PlusIcon, XIcon } from 'lucide-react'

import { TagOptions } from '@/components/tag-options'
import { peerTags, referenceTag } from '@/lib/outbound-reference'
import type { OutboundReference } from '@/sing-box/shared/dial'
import { Badge } from '@/components/reui/badge'
import { Sortable, SortableItem, SortableItemHandle } from '@/components/reui/sortable'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { findOutbound } from '@/lib/outbounds'
import { isGroup, label, type Destination } from '@/lib/policy'
import type { Profile } from '@/lib/profile'

export function MemberList({ profile, name, items, available, error, onChange }: {
  profile: Profile
  name: 'outbounds' | 'include_other_group'
  items: OutboundReference[]
  available: Destination[]
  error?: string
  onChange: (items: OutboundReference[], changedIndex?: number) => void
}) {
  const options = available.filter(section => {
    if (section.kind === 'endpoint' && (section.value.type === 'tailscale' || peerTags(section).length)) return true
    return !items.some(item => referenceTag(item) === label(section))
  })
  const rows = items.map((ref, index) => ({ ref, id: index + ':' + referenceTag(ref) }))
  const choices = [
    { title: '策略组', items: options.filter(isGroup) },
    { title: '节点', items: options.filter((item) => item.kind === 'outbound' && !isGroup(item)) },
    { title: '端点', items: options.filter((item) => item.kind === 'endpoint') },
  ].filter((choice) => choice.items.length)
  return (
    <div id={`group-${name}`} tabIndex={-1} className="scroll-my-4 py-2 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <span className="font-mono text-[13px]">{name}</span>
        <DropdownMenu>
          <DropdownMenuTrigger disabled={!options.length} render={
            <button type="button" className="inline-flex h-7 items-center gap-1 text-xs text-muted-foreground hover:text-primary disabled:opacity-50" />
          }>
            <PlusIcon className="size-3.5" />
            {name === 'outbounds' ? '添加成员' : '添加策略组'}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-72 w-64">
            {choices.map((choice) => (
              <DropdownMenuGroup key={choice.title}>
                <DropdownMenuLabel>{choice.title}</DropdownMenuLabel>
                {choice.items.map((item) => (
                  <DropdownMenuItem key={item.id} onClick={() => onChange([...items, label(item)])}>
                    {label(item)}
                    {isGroup(item) && item.extra.hidden && <span className="ml-auto text-xs text-muted-foreground">已隐藏</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
      {!!items.length && (
        <Sortable value={rows} getItemValue={row => row.id} onValueChange={next => onChange(next.map(row => row.ref))} className="mt-1.5 mb-1 divide-y overflow-hidden rounded-md border bg-background">
          {rows.map(({ ref, id }, index) => {
            const tag = referenceTag(ref)
            const section = findOutbound(profile, tag)
            return (
              <SortableItem key={id} value={id} className="flex min-h-10 items-center gap-2 bg-background py-1.5 pr-1.5 pl-2">
                <SortableItemHandle className="text-muted-foreground" aria-label={`拖动 ${tag}`}>
                  <GripVerticalIcon className="size-4" />
                </SortableItemHandle>
                <div className="min-w-0 flex-1">
                  <div className="truncate">{tag}</div>
                  {name === 'outbounds' && section?.kind === 'endpoint' && (
                    <TagOptions endpoints={profile.endpointRefs} value={ref}
                      onChange={next => onChange(items.map((item, i) => i === index ? next : item), index)} />
                  )}
                </div>
                <Badge variant="secondary">{!section ? '订阅节点 / 外部引用' : section.kind === 'endpoint' ? '端点' : isGroup(section) ? '策略组' : section.value.type === 'direct' ? '直连' : '节点'}</Badge>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`移除 ${tag}`} onClick={() => onChange(items.filter((_, i) => i !== index))}>
                  <XIcon />
                </Button>
              </SortableItem>
            )
          })}
        </Sortable>
      )}
    </div>
  )
}
