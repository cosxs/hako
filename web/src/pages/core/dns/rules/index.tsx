import { useQuery } from '@tanstack/react-query'
import { BookOpenIcon, SearchIcon } from 'lucide-react'
import { useMemo, useState } from 'react'

import { SingBoxDocs } from '@/components/fields'
import { RuleTable } from '@/components/rules/rule-table'
import { DeleteSectionDialog } from '@/components/tables/section-table'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useSave } from '@/hooks/use-save'
import { applyEdits } from '@/api/config'
import type { Profile } from '@/lib/profile'
import { loadDnsDefaults, readDnsRows, reorderCustomDnsRows, splitDnsRows, writeDnsRows, type DnsRow } from '@/pages/core/dns/rules/config'
import { DnsRuleDefaults } from '@/pages/core/dns/rules/defaults'
import { DnsRuleDialog, type DnsEditor } from '@/pages/core/dns/rules/dialog'
import { actionOf, dnsRulesError, matchRows, matchSummary, unhandledFields } from '@/pages/core/dns/rules/editor'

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
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [editor, setEditor] = useState<DnsEditor | null>(null)
  const [deleting, setDeleting] = useState<DnsRow | null>(null)
  const [defaultsOpen, setDefaultsOpen] = useState(false)
  const defaults = useQuery({
    queryKey: ['hako', 'dns-rule-defaults', profile.name, profile.revision],
    enabled: defaultsOpen,
    queryFn: ({ signal }) => loadDnsDefaults(signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const rows = useMemo(() => readDnsRows(profile), [profile])
  const { builtin, custom } = useMemo(() => splitDnsRows(rows), [rows])
  const save = useSave(
    async ({ next, restore }: { next: DnsRow[]; message: string; restore?: boolean }) => {
      const failure = dnsRulesError(profile, next)
      if (failure) throw new Error(failure)
      if (restore) await applyEdits(profile, { action: 'restore', kind: 'dns_rule' })
      else await writeDnsRows(profile, next)
    },
    ({ message }) => message,
    ({ restore }) => {
      if (restore) {
        setDefaultsOpen(false)
        setSearch('')
      }
      setEditor(null)
      setDeleting(null)
      setSelected(null)
    },
    'DNS 规则保存失败',
  )
  const apply = (next: DnsRow[], message: string) => save.mutate({ next, message })

  const tableRows = useMemo(() => custom.map((row) => {
    const { id, enabled, rule } = row
    const target = rule.server ? String(rule.server) : '—'
    const action = actionOf(rule)
    return {
      id, enabled, item: row, searchText: JSON.stringify(rule),
      cells: [matchSummary(rule), action, rule.tag ? `${target} · ${rule.tag}` : target],
    }
  }), [custom])
  const without = deleting ? rows.filter((row) => row.id !== deleting.id) : []
  // Check dependencies in the full execution order, including hidden defaults.
  const blocked = deleting && dnsRulesError(profile, rows.map((row) => row.id === deleting.id ? { ...row, enabled: false } : row))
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
          <Button type="button" variant="outline" size="sm" disabled={save.isPending} onClick={() => setDefaultsOpen(true)}>
            <BookOpenIcon /> 内置 DNS 规则
          </Button>
          <InputGroup className="h-8 w-44 max-w-full flex-1 sm:w-52 sm:flex-none">
            <InputGroupAddon><SearchIcon /></InputGroupAddon>
            <InputGroupInput aria-label="搜索 DNS 规则" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </InputGroup>
        </div>
      </div>
      <RuleTable
        title="DNS 规则"
        emptyText="暂无自定义 DNS 规则"
        minWidth="min-w-[430px]"
        rows={tableRows}
        columns={[
          { title: '匹配条件', style: 'font-mono text-[13px]', render: matchCell },
          { title: '动作', width: 'w-28 @2xl:w-36', style: 'font-mono text-[13px]' },
          { title: '服务器', width: 'w-24 @2xl:w-40', style: 'pr-4 font-mono text-[13px]' },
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
          setEditor({ index, row: { id: 'new', rule, enabled: true }, insert: true })
        }}
        onCopy={(source) => {
          const row = { ...source, id: 'copy', builtin: undefined, rule: { ...source.rule } }
          if (row.rule.tag) row.rule.tag = `${row.rule.tag}-copy`
          setEditor({ index: rows.indexOf(source) + 1, row, insert: true })
        }}
        onDelete={setDeleting}
        onToggle={(target, enabled) => apply(rows.map((row) => row === target ? { ...row, enabled } : row), enabled ? '已启用 DNS 规则' : '已停用 DNS 规则')}
        onReorder={(ids) => apply(reorderCustomDnsRows(rows, custom, ids), '已调整 DNS 规则顺序')}
      />
      {defaultsOpen ? (
        <DnsRuleDefaults
          profile={profile}
          builtin={builtin}
          defaults={defaults.data}
          error={defaults.error?.message}
          count={rows.length}
          pending={save.isPending}
          onEdit={(item) => setEditor({ ...item, insert: false })}
          onClose={() => setDefaultsOpen(false)}
          onRestore={(next) => save.mutate({ next, restore: true, message: '已恢复默认 DNS 规则' })}
        >
          {editDialog}
        </DnsRuleDefaults>
      ) : editDialog}
      <DeleteSectionDialog kind="DNS 规则" name={deleting ? `${actionOf(deleting.rule)} · ${matchSummary(deleting.rule)}` : ''}
        users={blocked ? [blocked] : []} open={!!deleting} pending={save.isPending}
        onDelete={() => apply(without, '已删除 DNS 规则')} onOpenChange={(open) => !open && setDeleting(null)} />
    </section>
  )
}
