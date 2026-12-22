import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { groupStateQuery } from '@/lib/groups'
import { effectToast, untilApplied } from '@/lib/hako'
import { TABS, type NodePatch, type NodeValues, type Tab } from '@/lib/node-draft'
import { fieldTab, NODE_FIELDS, nodeErrors, saveNode, nodeTabs, nodeValues, switchProtocol, tabDisabled } from '@/lib/node-fields'
import { copyName } from '@/lib/outbounds'
import { label, type OutboundItem, type Profile } from '@/lib/policy'
import { cn } from '@/lib/utils'
import { ProxyNodeFields } from '@/pages/policy/proxy-node-fields'

export function NodeDialog({ profile: initialProfile, section, copy = false, onOpenChange }: {
  profile: Profile
  section: OutboundItem | null
  copy?: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [profile] = useState(initialProfile)
  const client = useQueryClient()
  const editing = copy ? null : section
  const taken = profile.outbounds.filter((other) => other.id !== editing?.id).map(label)
  const sources = useQuery(groupStateQuery(profile.name))
  // Use final tags, including prefixes, before any group member filtering.
  const subscribed = useMemo(() => new Set(Object.values(sources.data?.nodes ?? {}).flatMap((nodes) => nodes.map((node) => node.tag))), [sources.data])
  const [values, setValues] = useState(() => {
    const initial = nodeValues(section)
    if (copy && section) initial.tag = copyName(profile, label(section), subscribed)
    return initial
  })
  const [tab, setTab] = useState<Tab>('general')
  const [submitted, setSubmitted] = useState(false)
  // Keep a manually chosen port across protocols, never SSH's suggested 22.
  const explicitPort = useRef(String(section?.value.server_port ?? ''))
  const type = String(values.type)
  const tabs = nodeTabs(type, values)
  const current = tabs.includes(tab) && !tabDisabled(tab, values) ? tab : 'general'
  const invalid = submitted ? nodeErrors(values, taken, subscribed) : {}

  const save = useMutation({
    mutationFn: (draft: NodeValues) => untilApplied(() => saveNode(profile, section, copy, draft)),
    onSuccess: ({ effect }, draft) => {
      effectToast(`${editing ? '已保存' : '已添加'} ${String(draft.tag).trim()}`, effect)
      client.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
    onError: (error: Error) => {
      toast.error(`保存失败：${error.message}`)
      sources.refetch()
    },
  })

  function change(patch: NodePatch) {
    if (patch.server_port != null) explicitPort.current = patch.server_port
    if (patch.type && patch.type !== type) {
      setValues(switchProtocol(values, patch.type, explicitPort.current))
      setTab('general')
      setSubmitted(false)
    } else {
      setValues((previous) => ({ ...previous, ...patch }))
    }
  }

  function submit() {
    if (save.isPending) return
    setSubmitted(true)
    const errors = submitted ? invalid : nodeErrors(values, taken, subscribed)
    if (Object.keys(errors).length) {
      const first = tabs.find((item) => item in errors || NODE_FIELDS.some((field) => field.key in errors && fieldTab(field, values) === item))
      setTab(first ?? 'general')
      return
    }
    save.mutate(values)
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className={cn('flex h-[min(39rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(1080px,calc(100%-2rem))]',
        type === 'ssh' && 'h-[min(34rem,calc(100dvh-2rem))]',
        type === 'hysteria2' && 'h-[min(46rem,calc(100dvh-2rem))]',
        type === 'naive' && 'h-[min(51rem,calc(100dvh-2rem))]')}>
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
          <DialogHeader className="gap-3.5 border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{editing ? '编辑节点' : '新增节点'}</DialogTitle>
            <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
            <Tabs value={current} onValueChange={(next) => setTab(next as Tab)}>
              <TabsList className="max-w-full overflow-x-auto">
                {tabs.map((item) => (
                  <TabsTrigger key={item} value={item} disabled={tabDisabled(item, values)}>
                    {TABS[item]}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </DialogHeader>
          <div key={current} className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
            <ProxyNodeFields tab={current} profile={profile} editing={editing} values={values} invalid={invalid} onChange={change} />
          </div>
          <DialogFooter className="flex-row justify-end border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner />}
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
