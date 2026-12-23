import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useMemo, useState } from 'react'

import { BuiltinRulesDialog } from '@/components/rules/builtin-rules-dialog'
import { RuleTable } from '@/components/rules/rule-table'
import { useSave } from '@/hooks/use-save'
import type { Profile } from '@/lib/profile'
import { routeAction } from '@/lib/route-actions'
import { ruleText, type RouteItem, type RuleKind } from '@/lib/rule-matches'
import {
  loadRouteDefaults, reorderRules, replaceRouteRules, routeActionTarget,
  routeDefaultsProblem, ruleKind, setRuleEnabled, splitRouteRules,
} from '@/pages/rules/rules/config'
import { DeleteRuleDialog } from '@/pages/rules/rules/delete-dialog'

const RuleDialog = lazy(() => import('@/pages/rules/rules/dialog').then(m => ({ default: m.RuleDialog })))

type Opened = { kind: RuleKind; section: RouteItem | null }

export function RouteRules({ profile, search, defaultsOpen, onCloseDefaults }: {
  profile?: Profile
  search: string
  defaultsOpen: boolean
  onCloseDefaults: (restored: boolean) => void
}) {
  const defaults = useQuery({
    queryKey: ['hako', 'route-rule-defaults', profile?.name, profile?.revision],
    enabled: defaultsOpen && !!profile,
    queryFn: ({ signal }) => loadRouteDefaults(signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const { builtin, custom } = useMemo(() => profile
    ? splitRouteRules(profile)
    : { builtin: [], custom: [] }, [profile])
  const [selected, setSelected] = useState<string | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [deleting, setDeleting] = useState<RouteItem | null>(null)

  const restore = useSave(async () => {
    if (!profile || !defaults.data) throw new Error('当前配置已切换，请重新确认')
    await replaceRouteRules(profile, defaults.data)
  }, '已恢复默认路由规则', () => {
    setSelected(null)
    onCloseDefaults(true)
  }, '恢复默认路由规则失败')

  const reorder = useSave(
    (ids: string[]) => reorderRules(profile!, custom, ids),
    '已调整规则顺序', undefined, '调整规则顺序失败',
  )
  const toggle = useSave(
    ({ section, enabled }: { section: RouteItem; enabled: boolean }) => setRuleEnabled(profile!, section, enabled),
    ({ enabled }) => enabled ? '已启用规则' : '已停用规则',
  )
  const busy = reorder.isPending || toggle.isPending || restore.isPending
  // The mutation stays pending until the refreshed profile arrives.
  const moved = reorder.isPending && reorder.variables
  const rows = useMemo(() => {
    const byName = moved && new Map(custom.map(section => [section.id, section]))
    const ordered = moved && byName
      ? moved.map(name => byName.get(name)).filter((section): section is RouteItem => !!section)
      : custom
    return ordered.map(section => {
      const text = ruleText(section)
      return {
        id: section.id, item: section, enabled: section.extra.enabled,
        cells: [text.type, text.value, routeAction(section), routeActionTarget(section) || '—'],
      }
    })
  }, [custom, moved])

  return (
    <>
      <RuleTable
        title="规则"
        emptyText="暂无自定义路由规则"
        minWidth="min-w-[480px]"
        rows={rows}
        columns={[
          { title: '类型', width: 'w-32 @3xl:w-40', style: 'font-mono text-[13px]' },
          { title: '值', style: 'font-mono text-[13px]' },
          { title: '动作', width: 'w-30 @3xl:w-36', style: 'font-mono text-[13px]' },
          { title: '出站 / 服务器', width: 'w-28 @3xl:w-48', style: 'pr-4' },
        ]}
        loading={!profile}
        busy={busy}
        search={search}
        selected={selected}
        onSelect={setSelected}
        onOpen={(section) => setOpened({ kind: ruleKind(section), section })}
        onAdd={(kind) => setOpened({ kind, section: null })}
        onDelete={setDeleting}
        onToggle={(section, enabled) => toggle.mutate({ section, enabled })}
        onReorder={(ids) => reorder.mutate(ids)}
      />

      {defaultsOpen && profile && (
        <BuiltinRulesDialog
          kind="route"
          builtin={builtin.map((section) => {
            const { type, value } = ruleText(section)
            return {
              id: section.id, enabled: section.extra.enabled,
              summary: type, parameter: value, action: routeAction(section),
              target: routeActionTarget(section),
            }
          })}
          count={builtin.length + custom.length}
          defaultCount={defaults.data?.rules.length ?? 0}
          problem={defaults.data ? routeDefaultsProblem(profile, defaults.data) : defaults.error?.message}
          pending={restore.isPending}
          onClose={() => onCloseDefaults(false)}
          onRestore={() => restore.mutate()}
        />
      )}
      {profile && opened && (
        <Suspense fallback={null}>
          <RuleDialog {...opened} profile={profile}
            onOpenChange={(open) => !open && setOpened(null)} />
        </Suspense>
      )}
      {profile && (
        <DeleteRuleDialog
          profile={profile}
          section={deleting}
          onOpenChange={(isOpen) => {
            if (isOpen) return
            if (deleting && selected === deleting.id) setSelected(null)
            setDeleting(null)
          }}
        />
      )}
    </>
  )
}
