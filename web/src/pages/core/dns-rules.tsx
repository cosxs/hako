import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpenIcon, SearchIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { SingBoxDocs } from '@/components/fields'
import { RuleTable } from '@/components/rules/rule-table'
import { DeleteSectionDialog } from '@/components/section-table'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { loadDnsDefaults, readDnsRows, reorderCustomDnsRows, replaceDnsRows, splitDnsRows, writeDnsRows, type DnsRow } from '@/lib/dns-rule-data'
import { actionOf, dnsRulesError, matchRows, matchSummary, unhandledFields } from '@/lib/dns-rules'
import { effectToast, untilApplied } from '@/lib/hako'
import { profileQuery, type Profile } from '@/lib/policy'
import { DnsRuleDefaults } from '@/pages/core/dns-rule-defaults'
import { DnsRuleDialog, type DnsEditor } from '@/pages/core/dns-rule-dialog'

function matchCell({ rule }: DnsRow, summary: string) {
  const count = matchRows(rule).length + unhandledFields(rule).length
  if (count < 2 || rule.type === 'logical') return summary
  return (
    <>
      <span className="hidden @3xl:inline">{summary}</span>
      <span className="flex items-center gap-1.5 @3xl:hidden">
        <span className="truncate">{summary.split(' · ')[0]}</span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">+{count - 1}</span>
      </span>
    </>
  )
}

export function DnsRules({ profile }: { profile: Profile }) {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [editor, setEditor] = useState<DnsEditor | null>(null)
  const [deleting, setDeleting] = useState<DnsRow | null>(null)
  const [defaultsOpen, setDefaultsOpen] = useState(false)
  const defaults = useQuery({
    queryKey: ['hako', 'dns-rule-defaults'],
    queryFn: loadDnsDefaults,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const { rows, error } = useMemo(() => {
    try {
      return { rows: readDnsRows(profile), error: '' }
    } catch (e) {
      return { rows: [], error: (e as Error).message }
    }
  }, [profile])
  const { builtin, custom } = useMemo(() => splitDnsRows(rows, defaults.data ?? []), [rows, defaults.data])
  const save = useMutation({
    mutationFn: ({ next, restore }: { next: DnsRow[]; message: string; restore?: boolean }) =>
      untilApplied(async () => {
        if (!restore) return writeDnsRows(profile, rows, next)
        // Anonymous section IDs may change if another tab edits the profile.
        const current = await queryClient.fetchQuery({ ...profileQuery, staleTime: 0 })
        if (current.config !== profile.config) throw new Error('当前配置已切换，请重新确认')
        const failure = dnsRulesError(current, next)
        if (failure) throw new Error(failure)
        await replaceDnsRows(current, next)
      }),
    onSuccess: async ({ effect }, { message, restore }) => {
      if (restore) {
        setDefaultsOpen(false)
        setSearch('')
      }
      setEditor(null)
      setDeleting(null)
      setSelected(null)
      effectToast(message, effect)
      await queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (e: Error) => toast.error(`DNS 规则保存失败：${e.message}`),
  })

  function apply(next: DnsRow[], message: string) {
    const failure = dnsRulesError(profile, next)
    if (failure) return toast.error(failure)
    save.mutate({ next, message })
  }

  const tableRows = custom.map((row) => {
    const { id, enabled, rule, comment } = row
    const target = rule.server ? String(rule.server) : '—'
    const action = actionOf(rule)
    return {
      id, enabled, item: row, searchText: JSON.stringify(rule),
      cells: [matchSummary(rule), action, rule.tag ? `${target} · ${rule.tag}` : target, comment],
    }
  })
  const without = deleting ? rows.filter((row) => row.id !== deleting.id) : []
  // Check dependencies in the full execution order, including hidden defaults.
  const blocked = deleting && dnsRulesError(profile, rows.map((row) => row === deleting ? { ...row, enabled: false } : row))
  const editDialog = editor && (
    <DnsRuleDialog profile={profile} rows={rows} editor={editor} pending={save.isPending}
      onClose={() => setEditor(null)} onSave={(next) => apply(next, '已保存 DNS 规则')} />
  )
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div className="flex items-center gap-3">
          <h3 className="text-[13px] font-semibold">DNS 规则</h3>
          <SingBoxDocs page="dns/rule" />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!defaults.data || save.isPending} onClick={() => setDefaultsOpen(true)}>
            <BookOpenIcon /> 内置 DNS 规则
          </Button>
          <InputGroup className="h-8 w-44 max-w-full flex-1 sm:w-52 sm:flex-none">
            <InputGroupAddon><SearchIcon /></InputGroupAddon>
            <InputGroupInput aria-label="搜索 DNS 规则" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </InputGroup>
        </div>
      </div>
      {defaults.error && !defaults.data ? (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-sm text-destructive">{defaults.error.message}</p>
          <Button variant="outline" size="sm" onClick={() => defaults.refetch()}>重试</Button>
        </div>
      ) : error ? <p role="alert" className="text-sm text-destructive">{error}</p> : (
        <RuleTable
          title="DNS 规则"
          loading={defaults.isPending}
          emptyText="暂无自定义 DNS 规则"
          minWidth="min-w-[430px]"
          rows={tableRows}
          columns={[
            { title: '匹配条件', style: 'font-mono text-[13px]', render: matchCell },
            { title: '动作', width: 'w-28 @2xl:w-36', style: 'font-mono text-[13px]' },
            { title: '服务器', width: 'w-24 @2xl:w-40', style: 'font-mono text-[13px]' },
            { title: '注释', width: 'w-0 overflow-hidden px-0 @2xl:w-36 @2xl:px-2', style: 'px-0 text-muted-foreground @2xl:pl-2 @2xl:pr-4' },
          ]}
          selected={selected}
          search={search}
          busy={save.isPending}
          onSelect={setSelected}
          onOpen={(row) => setEditor({ index: rows.indexOf(row), row, insert: false })}
          onAdd={(kind) => {
            const at = rows.findIndex((row) => row.id === selected)
            // An unselected insert must precede the built-in FakeIP catch-all.
            const index = at >= 0 ? at + 1 : builtin[0]?.index ?? rows.length
            const rule = kind === 'logical' ? { type: 'logical', mode: 'and', rules: [] } : {}
            setEditor({ index, row: { id: 'new', rule, comment: '', enabled: true }, insert: true })
          }}
          onCopy={(source) => {
            const row = { ...source, id: 'copy', section: undefined, builtin: undefined, rule: { ...source.rule } }
            if (row.rule.tag) row.rule.tag = `${row.rule.tag}-copy`
            setEditor({ index: rows.indexOf(source) + 1, row, insert: true })
          }}
          onDelete={setDeleting}
          onToggle={(target, enabled) => apply(rows.map((row) => row === target ? { ...row, enabled } : row), enabled ? '已启用 DNS 规则' : '已停用 DNS 规则')}
          onReorder={(ids) => apply(reorderCustomDnsRows(rows, custom, ids), '已调整 DNS 规则顺序')}
        />
      )}
      {defaultsOpen && defaults.data ? (
        <DnsRuleDefaults
          profile={profile}
          builtin={builtin}
          defaults={defaults.data}
          count={error ? null : rows.length}
          pending={save.isPending}
          onEdit={(item) => setEditor({ ...item, insert: false })}
          onClose={() => setDefaultsOpen(false)}
          onRestore={(next) => save.mutate({ next, restore: true, message: '已恢复默认 DNS 规则' })}
        >
          {editDialog}
        </DnsRuleDefaults>
      ) : editDialog}
      <DeleteSectionDialog kind="DNS 规则" name={deleting ? deleting.comment || `${actionOf(deleting.rule)} · ${matchSummary(deleting.rule)}` : ''}
        users={blocked ? [blocked] : []} open={!!deleting} pending={save.isPending}
        onDelete={() => apply(without, '已删除 DNS 规则')} onOpenChange={(open) => !open && setDeleting(null)} />
    </section>
  )
}
