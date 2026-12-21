import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpenIcon, SearchIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { effectToast, untilApplied } from '@/lib/hako'
import { profileQuery, subscriptionsQuery } from '@/lib/policy'
import { routeAction } from '@/lib/route-actions'
import { loadRouteDefaults, replaceRouteRules, routeDefaultsProblem, splitRouteRules } from '@/lib/route-rule-data'
import { routeActionTarget, reorderRules, ruleKind, ruleText, setRuleEnabled, routeRules, type RuleKind } from '@/lib/rules'
import type { UciSection } from '@/lib/uci'
import { cn } from '@/lib/utils'
import { BuiltinRulesDialog } from '@/pages/rules/builtin-rules-dialog'
import { RuleDialog } from '@/pages/rules/rule-dialog'
import { RuleTable } from '@/pages/rules/rule-table'
import { RuleSetList } from '@/pages/rules/rule-sets'
import { RouteSettings } from '@/pages/rules/route-settings'
import { DeleteRuleDialog } from '@/pages/rules/small-dialogs'

type Opened = { kind: RuleKind; section: UciSection | null }

type Tab = 'rules' | 'sets' | 'route'

// the rules of the profile in use, as Surge lists them: matched from the
// top. A rule is selected by a click and opened by a double click, and
// dragged to another place. The rule sets they name, and the rest of the
// route with the default outbound, are apart, as sing-box has them
export function RulesPage() {
  const queryClient = useQueryClient()
  const profileResult = useQuery(profileQuery)
  const subscriptionsResult = useQuery(subscriptionsQuery)
  const profile = profileResult.data
  const subscriptions = subscriptionsResult.data ?? []
  const error = (profileResult.error ?? subscriptionsResult.error)?.message

  const [tab, setTab] = useState<Tab>('rules')
  const [defaultsOpen, setDefaultsOpen] = useState(false)
  const defaults = useQuery({
    queryKey: ['hako', 'route-rule-defaults'],
    queryFn: loadRouteDefaults,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const { builtin, custom, insertBefore } = profile && defaults.data
    ? splitRouteRules(profile, defaults.data)
    : { builtin: [], custom: [], insertBefore: undefined }
  const [selected, setSelected] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [opened, setOpened] = useState<Opened | null>(null)
  const [deleting, setDeleting] = useState<UciSection | null>(null)
  // the order dragged to, until the profile read again has it
  const [moved, setMoved] = useState<string[] | null>(null)

  // once for each failure, not again at each refetch failing as well
  useEffect(() => {
    if (error) toast.error(`读取配置失败：${error}`, { id: 'rules-error' })
  }, [error])

  const restore = useMutation({
    mutationFn: () => untilApplied(async () => {
      const current = await queryClient.fetchQuery({ ...profileQuery, staleTime: 0 })
      if (current.config !== profile?.config || !defaults.data) throw new Error('当前配置已切换，请重新确认')
      await replaceRouteRules(current, defaults.data)
    }),
    onSuccess: async ({ effect }) => {
      setDefaultsOpen(false)
      setSelected(null)
      setSearch('')
      effectToast('已恢复默认路由规则', effect)
      await queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (failure: Error) => toast.error(`恢复默认路由规则失败：${failure.message}`),
  })

  const reorder = useMutation({
    mutationFn: (names: string[]) => untilApplied(() => reorderRules(profile!, custom, names)),
    onSuccess: async ({ effect }) => {
      effectToast('已调整规则顺序', effect)
      await queryClient.invalidateQueries({ queryKey: ['hako'] })
      setMoved(null)
    },
    onError: (failure: Error) => {
      toast.error(`无法调整顺序：${failure.message}`)
      setMoved(null)
    },
  })

  const toggle = useMutation({
    mutationFn: ({ section, enabled }: { section: UciSection; enabled: boolean }) => untilApplied(() => setRuleEnabled(profile!, section, enabled)),
    onSuccess: ({ effect }, { enabled }) => {
      effectToast(enabled ? '已启用规则' : '已停用规则', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (failure: Error) => toast.error(`保存失败：${failure.message}`),
  })

  const busy = reorder.isPending || toggle.isPending || restore.isPending
  const byName = new Map(custom.map((section) => [section['.name'], section]))
  const ordered = moved ? moved.map((name) => byName.get(name)).filter((section): section is UciSection => !!section) : custom

  const rows = ordered.map((section) => {
    const text = ruleText(profile!, section)
    const target = routeActionTarget(profile!, subscriptions, section)
    return {
      id: section['.name'], item: section, enabled: section.enabled !== '0',
      cells: [text.type, text.value, routeAction(section), target || '—', String(section.comment ?? '')],
    }
  })
  const editor = profile && opened && (
    <RuleDialog {...opened} profile={profile} subscriptions={subscriptions} insertBefore={insertBefore}
      onOpenChange={(open) => !open && setOpened(null)} />
  )

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
          <TabsList>
            <TabsTrigger value="rules">规则</TabsTrigger>
            <TabsTrigger value="sets">规则集</TabsTrigger>
            <TabsTrigger value="route">设置</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab !== 'route' && (
          <div className="flex min-w-0 max-w-full items-center gap-2">
            {tab === 'rules' && (
              <Button type="button" variant="outline" size="sm" disabled={!profile || !defaults.data || busy} onClick={() => setDefaultsOpen(true)}>
                <BookOpenIcon /> 内置路由规则
              </Button>
            )}
            <InputGroup className={cn('h-8 min-w-0', tab === 'rules' ? 'w-44 sm:w-52' : 'w-64')}>
              <InputGroupAddon><SearchIcon /></InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={tab === 'rules' ? '搜索规则' : '搜索规则集'}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </InputGroup>
          </div>
        )}
      </div>

      {tab === 'route' ? (
        profile && <RouteSettings profile={profile} subscriptions={subscriptions} />
      ) : tab === 'sets' ? (
        <RuleSetList profile={profile} search={search} />
      ) : defaults.error && !defaults.data ? (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-sm text-destructive">{defaults.error.message}</p>
          <Button variant="outline" size="sm" onClick={() => defaults.refetch()}>重试</Button>
        </div>
      ) : (
        <RuleTable
          title="规则"
          emptyText="暂无自定义路由规则"
          minWidth="min-w-[480px]"
          rows={rows}
          columns={[
            { title: '类型', width: 'w-32 @3xl:w-40', style: 'font-mono text-[13px]' },
            { title: '值', style: 'font-mono text-[13px]' },
            { title: '动作', width: 'w-30 @3xl:w-36', style: 'font-mono text-[13px]' },
            { title: '出站 / 服务器', width: 'w-28 @3xl:w-36' },
            { title: '注释', width: 'hidden w-36 @3xl:table-cell', style: 'hidden pr-4 text-muted-foreground @3xl:table-cell' },
          ]}
          loading={!profile || defaults.isPending}
          busy={busy}
          search={search}
          selected={selected}
          onSelect={setSelected}
          onOpen={(section) => setOpened({ kind: ruleKind(section), section })}
          onAdd={(kind) => setOpened({ kind, section: null })}
          onDelete={setDeleting}
          onToggle={(section, enabled) => toggle.mutate({ section, enabled })}
          onReorder={(ids) => { setMoved(ids); reorder.mutate(ids) }}
        />
      )}

      {defaultsOpen && profile && defaults.data ? (
        <BuiltinRulesDialog
          kind="route"
          builtin={builtin.map((section) => {
            const { type, value } = ruleText(profile, section)
            return {
              id: section['.name'], enabled: section.enabled !== '0', comment: String(section.comment ?? ''),
              summary: [type, value].filter(Boolean).join(' '), action: routeAction(section),
              target: routeActionTarget(profile, subscriptions, section),
              onEdit: () => setOpened({ kind: ruleKind(section), section }),
            }
          })}
          count={routeRules(profile).length}
          defaultCount={defaults.data.rules.length}
          problem={routeDefaultsProblem(profile, defaults.data)}
          pending={restore.isPending}
          onClose={() => setDefaultsOpen(false)}
          onRestore={() => restore.mutate()}
        >
          {editor}
        </BuiltinRulesDialog>
      ) : editor}
      {profile && (
        <DeleteRuleDialog
          profile={profile}
          subscriptions={subscriptions}
          section={deleting}
          onOpenChange={(isOpen) => {
            if (isOpen) return
            if (deleting && selected === deleting['.name']) setSelected(null)
            setDeleting(null)
          }}
        />
      )}
    </div>
  )
}
