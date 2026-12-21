import { GripVerticalIcon, PlusIcon, XIcon } from 'lucide-react'

import { Badge } from '@/components/reui/badge'
import { Sortable, SortableItem, SortableItemHandle } from '@/components/reui/sortable'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { findOutbound } from '@/lib/outbounds'
import { isGroup, label, type Profile } from '@/lib/policy'
import { outboundText } from '@/lib/rules'
import type { ConfigSection } from '@/lib/config'

export function MemberList({ profile, name, items, available, error, onChange }: {
  profile: Profile
  name: 'outbounds' | 'include_other_group'
  items: string[]
  available: ConfigSection[]
  error?: string
  onChange: (items: string[]) => void
}) {
  const options = available.filter((section) => !items.includes(section['.name']) && !items.includes(label(section)))
  const choices = [
    { title: '策略组', items: options.filter(isGroup) },
    { title: '节点', items: options.filter((item) => !isGroup(item)) },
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
                  <DropdownMenuItem key={item['.name']} onClick={() => onChange([...items, item['.name']])}>
                    {outboundText(profile, item['.name'])}
                    {isGroup(item) && item.hidden === '1' && <span className="ml-auto text-xs text-muted-foreground">已隐藏</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
      {!!items.length && (
        <Sortable value={items} getItemValue={(ref) => ref} onValueChange={onChange} className="mt-1.5 mb-1 divide-y overflow-hidden rounded-md border bg-background">
          {items.map((ref) => {
            const section = findOutbound(profile, ref)
            const text = outboundText(profile, ref)
            return (
              <SortableItem key={ref} value={ref} className="flex h-10 items-center gap-2 bg-background pr-1.5 pl-2">
                <SortableItemHandle className="text-muted-foreground" aria-label={`拖动 ${text}`}>
                  <GripVerticalIcon className="size-4" />
                </SortableItemHandle>
                <span className="min-w-0 flex-1 truncate">{text}</span>
                <Badge variant="secondary">{!section ? '订阅节点 / 外部引用' : isGroup(section) ? '策略组' : section.type === 'direct' ? '直连' : '节点'}</Badge>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`移除 ${text}`} onClick={() => onChange(items.filter((item) => item !== ref))}>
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
