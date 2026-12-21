import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { AddTile, Section, SectionAction, Tile } from '@/components/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { groupAction, groupStateQuery } from '@/lib/groups'
import { statusQuery } from '@/lib/hako'
import { GROUP_TYPES, isGroup, label, NODE_PROTOCOLS, NODE_TYPES, type DelayTarget, type Profile } from '@/lib/policy'
import { applying, setOptions, type ConfigSection } from '@/lib/config'
import { Members } from '@/pages/policy/members'
import { usePolicyRuntime } from '@/pages/policy/runtime'
import { DeleteOutboundDialog } from '@/pages/policy/delete-outbound-dialog'
import { GroupDialog, NodeDialog } from '@/pages/policy/lazy-dialogs'
import { LatencyText } from '@/pages/policy/latency-badge'

function TestItem({ target, testingAll = false }: { target: DelayTarget; testingAll?: boolean }) {
  const { runtime, group, testing, test } = usePolicyRuntime()
  const available = 'node' in target ? runtime?.available && runtime.names.includes(target.node) && !group(target.node) : group(target.group)
  const busy = testingAll || testing('node' in target ? target.node : target.group)
  return (
    <DropdownMenuItem disabled={!available || busy} closeOnClick={false} onClick={() => test(target)}>
      {busy ? '测试中…' : '测试延迟'}
    </DropdownMenuItem>
  )
}

// the tag of the group the Global mode uses, which holds every node:
// testing it tests them all
function globalTag(profile: Profile | undefined) {
  const section = profile?.outbounds.find((item) => item['.name'] === profile.globalGroup)
  return section ? label(section) : null
}

export function NodesSection({ profile }: { profile: Profile | undefined }) {
  const { group, delay, testing, test } = usePolicyRuntime()
  // the dialog, mounted anew each time it opens: section null to add one,
  // copy to add one like it
  const [dialog, setDialog] = useState<{ section: ConfigSection | null; copy: boolean } | null>(null)
  const [deleting, setDeleting] = useState<ConfigSection | null>(null)
  const openDialog = (section: ConfigSection | null, copy = false) => setDialog({ section, copy })
  const nodes = useMemo(() => profile?.outbounds.filter((section) => !isGroup(section) && section.hidden !== '1') ?? [], [profile])
  const client = useQueryClient()
  const toggle = useMutation({
    mutationFn: (node: ConfigSection) => applying(profile!.config, () =>
      setOptions(profile!.config, node['.name'], { enabled: node.enabled === '0' ? '1' : '0' })),
    onSuccess: () => client.invalidateQueries({ queryKey: ['hako'] }),
    onError: (error: Error) => toast.error(error.message),
  })
  const all = globalTag(profile)
  const busy = all ? testing(all) : false

  return (
    <Section
      title="节点"
      action={
        <SectionAction busy={busy} disabled={!all || !group(all) || nodes.some((node) => testing(label(node)))} onClick={() => all && test({ group: all })}>
          测试全部
        </SectionAction>
      }
    >
      {nodes.map((node) => (
        <Tile
          key={node['.name']}
          caption={NODE_TYPES[node.type as string] ?? String(node.type)}
          name={label(node)}
          foot={node.enabled === '0' ? '已停用' : <LatencyText delay={delay(label(node))} testing={busy || testing(label(node))} />}
        >
          {/* a protocol the dialog has no fields for is left as it is */}
          <DropdownMenuItem disabled={!(String(node.type) in NODE_PROTOCOLS)} onClick={() => openDialog(node)}>
            编辑节点…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!(String(node.type) in NODE_PROTOCOLS)} onClick={() => openDialog(node, true)}>
            创建副本
          </DropdownMenuItem>
          <DropdownMenuItem disabled={toggle.isPending} onClick={() => toggle.mutate(node)}>
            {node.enabled === '0' ? '启用节点' : '停用节点'}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => setDeleting(node)}>
            删除节点…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <TestItem target={{ node: label(node) }} testingAll={busy} />
        </Tile>
      ))}
      <AddTile label="添加节点" onClick={profile ? () => openDialog(null) : undefined} />
      {dialog && profile && (
        <Suspense>
          <NodeDialog profile={profile} section={dialog.section} copy={dialog.copy} onOpenChange={(open) => !open && setDialog(null)} />
        </Suspense>
      )}
      <DeleteOutboundDialog profile={profile} section={deleting} kind="节点" onOpenChange={(open) => !open && setDeleting(null)} />
    </Section>
  )
}

// the current outbound of a running group, shortened
function Now({ tag, name = (member) => member }: { tag: string; name?: (member: string) => string }) {
  const { runtime, group } = usePolicyRuntime()
  const now = group(tag)?.now
  if (now) return <span className="truncate text-muted-foreground">{name(now)}</span>
  const stopped = runtime && !runtime.available && runtime.reason === 'not_running'
  return <span className="text-muted-foreground">{stopped ? '未运行' : '-'}</span>
}

// the groups of the profile; the one of the Global mode comes first, in that
// mode only: the mode sing-box runs with, else the one chosen
export function GroupsSection({ profile }: { profile: Profile | undefined }) {
  const { data: status } = useQuery(statusQuery)
  const client = useQueryClient()
  const [showHidden, setShowHidden] = useState(false)
  const state = useQuery(groupStateQuery(profile?.config ?? ''))
  const providers = profile?.outbounds.filter((item) => isGroup(item) && item.policy_path && item.enabled !== '0') ?? []
  const update = useMutation({
    mutationFn: async (items: ConfigSection[]) => {
      for (const item of items) {
        try {
          const result = await groupAction('update', profile!.config, item['.name'])
          toast.success(label(item) + (result.changed ? ' 已更新' : ' 已是最新'))
        } catch (error) {
          toast.error(label(item) + ' 更新失败', { description: (error as Error).message })
        }
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['hako'] }),
  })
  const { group, test, testing } = usePolicyRuntime()
  // the dialog, mounted anew each time it opens: section null to add one,
  // copy to add one like it
  const [dialog, setDialog] = useState<{ section: ConfigSection | null; copy: boolean } | null>(null)
  const [deleting, setDeleting] = useState<ConfigSection | null>(null)
  const openDialog = (section: ConfigSection | null, copy = false) => setDialog({ section, copy })
  const mode = (status?.running && status.clash_api?.mode) || profile?.mode || ''

  const groups = useMemo(() => {
    if (!profile) return [] as ConfigSection[]
    const global = mode.toLowerCase() === 'global' ? profile.globalGroup : null
    const shown = profile.outbounds.filter((section) => isGroup(section) && (section['.name'] === 'global' ? section['.name'] === global : showHidden || section.hidden !== '1'))
    return [...shown.filter((section) => section['.name'] === global), ...shown.filter((section) => section['.name'] !== global)]
  }, [profile, mode, showHidden])

  const running = groups.map(label).filter((tag) => group(tag))

  return (
    <Section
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
      {groups.map((section) => {
        const tag = label(section)
        const builtin = section['.name'] === 'global'
        const caption = [GROUP_TYPES[String(section.type)], !builtin && section.hidden === '1' && '已隐藏', section.policy_path && '订阅'].filter(Boolean).join(' · ')
        return (
          <Tile key={section['.name']} caption={caption} name={tag} foot={<Now tag={tag} />}>
            {/* the group of the Global mode is the generator's own */}
            <DropdownMenuItem disabled={builtin} onClick={() => openDialog(section)}>
              编辑策略组…
            </DropdownMenuItem>
            <DropdownMenuItem disabled={builtin} onClick={() => openDialog(section, true)}>
              创建副本
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" disabled={builtin} onClick={() => setDeleting(section)}>
              删除策略组…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {section.policy_path && (
              <>
                <DropdownMenuItem disabled={update.isPending || section.enabled === '0'} onClick={() => update.mutate([section])}>更新订阅</DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <TestItem target={{ group: tag }} />
            <DropdownMenuSeparator />
            <Members tag={tag} />
          </Tile>
        )
      })}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error.message}</p>}
      <AddTile label="添加策略组" onClick={profile ? () => openDialog(null) : undefined} />
      {dialog && profile && (
        <Suspense>
          <GroupDialog
            state={state.data}
            profile={profile}
            section={profile.outbounds.find((group) => group['.name'] === dialog.section?.['.name']) ?? dialog.section}
            copy={dialog.copy}
            onOpenChange={(open) => !open && setDialog(null)}
          />
        </Suspense>
      )}
      <DeleteOutboundDialog profile={profile} section={deleting} kind="策略组" onOpenChange={(open) => !open && setDeleting(null)} />
    </Section>
  )
}
