import { useWindowRows } from '@/hooks/use-window-rows'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { AddTile, Section, SectionAction, Tile } from '@/components/layout/tiles'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { invalidateProfile, refreshRuntime } from '@/api/cache'
import type { GroupState } from '@/lib/groups'
import { statusQuery } from '@/api/runtime'
import { GROUP_TYPES, isGroup, label, type OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { OutboundActions, OutboundDialogs, type DialogState } from '@/pages/policy/dialogs'
import { updateGroup } from '@/pages/policy/groups/subscription'
import { Members, Now, TestItem } from '@/pages/policy/runtime/menu'
import { usePolicyRuntime } from '@/pages/policy/runtime/use-runtime'

// the groups of the profile; the one of the Global mode comes first, in that
// mode only: the mode sing-box runs with, else the one chosen
export function GroupsSection({ profile, state, error }: { profile?: Profile; state?: GroupState; error: Error | null }) {
  const { data: status } = useQuery(statusQuery)
  const client = useQueryClient()
  const [showHidden, setShowHidden] = useState(false)
  const providers = profile?.outbounds.filter((item) => isGroup(item) && item.extra.subscription?.enabled && item.extra.enabled) ?? []
  const update = useMutation({
    mutationFn: async (items: OutboundItem[]) => {
      for (const item of items) {
        try {
          const result = await updateGroup(profile!.name, item.id)
          toast.success(label(item) + (result.changed ? ' 已更新' : ' 已是最新'))
        } catch (error) {
          toast.error(label(item) + ' 更新失败', { description: (error as Error).message })
        }
      }
    },
    onSettled: () => Promise.all([invalidateProfile(client), refreshRuntime(client)])
      .catch(() => toast.warning('未能刷新策略组，请稍后重试。')),
  })
  const { group, test, testing } = usePolicyRuntime()
  const [dialog, setDialog] = useState<DialogState>(null)
  const mode = (status?.running && status.clash_api?.mode) || profile?.mode || ''

  const groups = useMemo(() => {
    if (!profile) return [] as OutboundItem[]
    const global = mode.toLowerCase() === 'global' ? profile.globalGroup : null
    const shown = profile.outbounds.filter((section) => isGroup(section) && (section.id === 'global' ? section.id === global : showHidden || !section.extra.hidden))
    return [...shown.filter((section) => section.id === global), ...shown.filter((section) => section.id !== global)]
  }, [profile, mode, showHidden])

  const running = groups.map(label).filter((tag) => group(tag))

  const windowed = useWindowRows<HTMLDivElement>(groups.length + 1, 'grid')
  return (
    <Section
      grid={{ ref: windowed.ref, style: { paddingTop: windowed.before, paddingBottom: windowed.after } }}
      title="策略组"
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" size="sm" variant={showHidden ? 'secondary' : 'ghost'} aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? '收起隐藏组' : '显示隐藏组'}
          </Button>
          <SectionAction busy={update.isPending} disabled={!providers.length} onClick={() => update.mutate(providers)}>全部更新</SectionAction>
          <SectionAction busy={running.some(testing)} disabled={!running.length} onClick={() => running.forEach((group) => test({ group }))}>测试全部</SectionAction>
        </div>
      }
    >
      {groups.slice(windowed.start, windowed.end).map((section) => {
        const tag = label(section)
        const builtin = section.id === 'global'
        const source = section.extra.subscription
        const subscription = source?.enabled ? '订阅' : source?.policy_path ? '订阅已停用' : ''
        const caption = [GROUP_TYPES[section.value.type], !builtin && section.extra.hidden && '已隐藏', subscription].filter(Boolean).join(' · ')
        return (
          <Tile key={section.id} caption={caption} name={tag} foot={<Now tag={tag} />}>
            <OutboundActions item={section} disabled={builtin} open={setDialog} />
            <DropdownMenuSeparator />
            {source?.enabled && (
              <>
                <DropdownMenuItem disabled={update.isPending || !section.extra.enabled} onClick={() => update.mutate([section])}>更新订阅</DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <TestItem target={{ group: tag }} />
            <DropdownMenuSeparator />
            <Members tag={tag} />
          </Tile>
        )
      })}
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      {windowed.end > groups.length && <AddTile label="添加策略组" onClick={profile ? () => setDialog({ action: 'add', section: null }) : undefined} />}
      <OutboundDialogs kind="策略组" profile={profile} dialog={dialog} state={state} close={() => setDialog(null)} />
    </Section>
  )
}
