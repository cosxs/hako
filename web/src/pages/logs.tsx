import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { FieldRow, FieldSection, SaveButton, SwitchRow, UnitInput } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDraft, type DraftEvents } from '@/hooks/use-draft'
import { useSave } from '@/hooks/use-save'
import { logSettingsQuery, logQuery, saveLogSettings, validDays, type LogName, type LogSettings } from '@/api/logs'

const LOGS: Record<LogName, string> = { app: '插件日志', core: '内核日志' }

// the logs: how long they are kept, and today's plugin and core logs, each
// refreshed every few seconds
export function LogsPage() {
  const [tab, setTab] = useState<LogName>('app')

  return (
    <div className="flex w-full max-w-[1120px] flex-col gap-6">
      <LogSettingsForm />
      <section className="flex flex-col gap-3">
        <Tabs value={tab} onValueChange={(next) => setTab(next as LogName)}>
          <TabsList>
            {(Object.keys(LOGS) as LogName[]).map((name) => (
              <TabsTrigger key={name} value={name}>
                {LOGS[name]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <LogView key={tab} name={tab} />
      </section>
    </div>
  )
}

function LogSettingsForm() {
  const { data } = useQuery(logSettingsQuery)
  const draft = useDraft(data)
  if (!draft.source) return <Skeleton className="h-28 w-full rounded-lg xl:w-[calc(50%-12px)]" />
  return <LogSettingsFields key={draft.source.base.revision} values={draft.source} draft={draft} />
}

function LogSettingsFields({ values, draft }: { values: LogSettings; draft: DraftEvents }) {
  const [autoClean, setAutoClean] = useState(values.autoClean)
  const [days, setDays] = useState(values.retentionDays)
  const [touched, setTouched] = useState(false)
  const invalid = autoClean && !validDays(days)

  const save = useSave(
    () => saveLogSettings({ ...values, autoClean, retentionDays: autoClean ? days : values.retentionDays }, values),
    '已保存日志设置', undefined, { onSynced: draft.release },
  )

  return (
    <form
      noValidate
      inert={save.isPending}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        setTouched(true)
        if (!invalid) save.mutate()
      }}
    >
      {/* one card, half the width as in the core settings */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <FieldSection title="日志设置">
          <SwitchRow id="logs-auto-clean" label="自动清理" checked={autoClean} onCheckedChange={next => { draft.onChange(); setAutoClean(next) }} />
          {autoClean && (
            <FieldRow label="保留天数" htmlFor="logs-days" wide>
              <UnitInput id="logs-days" value={days} unit="天" invalid={touched && invalid} onChange={next => { draft.onChange(); setDays(next) }} />
            </FieldRow>
          )}
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}

// a log of today, read again from where it was cleared every few seconds;
// clearing only empties the view, the file is kept
function LogView({ name }: { name: LogName }) {
  const client = useQueryClient()
  const query = logQuery(name)
  const { data, error } = useQuery(query)
  const clear = async () => {
    await client.cancelQueries({ queryKey: query.queryKey })
    client.setQueryData(query.queryKey, previous => previous && { ...previous, content: '' })
  }
  const output = useRef<HTMLPreElement>(null)
  const content = data?.content ?? ''

  // follows the end of the log unless scrolled up to read
  const following = useRef(true)
  useEffect(() => {
    const node = output.current
    if (node && following.current) node.scrollTop = node.scrollHeight
  }, [content])

  const failure = error?.message
  useEffect(() => {
    if (failure) toast.error(`读取日志失败：${failure}`, { id: 'log-error' })
  }, [failure])

  return (
    <div className="flex flex-col gap-2">
      <pre
        ref={output}
        className="h-[min(32rem,60dvh)] overflow-auto rounded-xl border bg-muted/30 px-3.5 py-2.5 font-mono text-xs leading-5 whitespace-pre"
        onScroll={(event) => {
          const node = event.currentTarget
          following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
        }}
      >
        {content || <span className="text-muted-foreground">没有新的日志</span>}
      </pre>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>只显示当天的日志，每 3 秒刷新</span>
        <Button type="button" variant="outline" size="sm" title="只清空这里显示的内容，日志文件不删除" onClick={clear}>
          清空
        </Button>
      </div>
    </div>
  )
}
