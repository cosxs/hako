import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { editProfile, profilesQuery, sourceProfile, viewProfile, type ProfileEntry } from '@/api/profiles'
import { Skeleton } from '@/components/ui/skeleton'
import { useSave } from '@/hooks/use-save'
import { downloadJSON, importedTitle } from './files'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'

export type DocumentType = 'raw' | 'site' | 'runtime' | 'actual'

export function ViewDialog({ profile, kind, onOpenChange }: { profile: ProfileEntry; kind: DocumentType; onOpenChange: (open: boolean) => void }) {
  const [local, setLocal] = useState<{ content: string; revision: string; name: string } | null>(null)
  const client = useQueryClient()
  const runtime = kind === 'runtime' || kind === 'actual'
  const device = kind === 'site' || !!local
  const readOnly = runtime || (!device && profile.type === 'remote')
  const [draft, setDraft] = useState<string | null>(null)
  const { data, error, isPending } = useQuery({
    queryKey: ['hako', 'profile-view', profile.name, kind],
    queryFn: ({ signal }) => runtime ? viewProfile(profile.name, kind === 'actual', signal) : sourceProfile(profile.name, kind === 'site', signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const content = draft ?? local?.content ?? data?.content ?? ''
  const original = useMemo(() => {
    if (runtime || device || !data) return null
    try { return JSON.parse(data.content) } catch { return null }
  }, [runtime, device, data])
  const missingDNS = original && !(Array.isArray(original.route?.rules) ? original.route.rules : []).some((r: { action?: string }) => r.action === 'hijack-dns')
  const extraInbounds = (Array.isArray(original?.inbounds) ? original.inbounds : []).filter((v: { type: string; tag?: string }) =>
    v.type !== 'tun' && v.tag !== 'dns-in')
  const stageInbounds = useMutation({
    mutationFn: async () => {
      const { profile: name } = await client.fetchQuery(profilesQuery)
      const current = await sourceProfile(name, true)
      const site = JSON.parse(current.content)
      const taken = new Set((site.inbounds ?? []).map((v: { tag?: string }) => v.tag))
      const added = extraInbounds.filter((v: { tag?: string }) => !v.tag || !taken.has(v.tag))
      if (!added.length) throw new Error('同名入站已存在，请在本机配置中手动调整')
      site.inbounds = [...(site.inbounds ?? []), ...added]
      setLocal({ name, revision: current.revision, content: JSON.stringify(site, null, 2) })
    },
    onError: (error: Error) => toast.error(error.message),
  })
  function addDNSRules() {
    const next = JSON.parse(content)
    next.route ??= {}
    next.route.rules ??= []
    if (!Array.isArray(next.route.rules)) return
    if (next.route.rules[0]?.action !== 'sniff') next.route.rules.unshift({ action: 'sniff' })
    next.route.rules.splice(1, 0, { protocol: ['dns'], action: 'hijack-dns' })
    setDraft(JSON.stringify(next, null, 2))
  }
  const save = useSave(async () => {
    importedTitle(content, '')
    return editProfile(device ? 'device' : 'raw', local?.name ?? profile.name, content, local?.revision ?? data?.revision)
  }, '已保存配置', () => onOpenChange(false), { outbounds: true, onDiscard: () => onOpenChange(false) })
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
        <DialogHeader className="border-b px-6 pt-5 pb-3.5">
          <DialogTitle>{device ? '本机配置 · sing-box.json' : profile.title + (runtime ? (kind === 'actual' ? ' · 实际运行' : ' · 配置预览') : ' · 原始配置')}</DialogTitle>
          <DialogDescription>
            {device ? '所有配置共享。入站和 API 的启用状态在对应页面管理。' :
              kind === 'actual' ? '运行实例当前使用的配置。导出可能含节点凭据和 API 密钥。' :
              runtime ? '按当前本机设置和订阅生成，只读。导出文件可能包含节点凭据和 API 密钥。' :
              readOnly ? '远程配置只读。需要编辑时请先复制为本地配置。' :
              '保存时检查合并结果。入站、日志、API 和缓存使用本机设置，订阅节点在运行时展开。'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
          {isPending && <Skeleton className="h-full w-full rounded-lg" />}
          {local && <p className="text-sm text-amber-700 dark:text-amber-400">已把未重名的自定义入站加入本机草稿。新增 Mixed 和 TProxy 默认停用，其他入站请确认监听地址和端口。</p>}
          {data && draft === null && missingDNS && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            未找到 hijack-dns 规则，请检查 DNS 接管。
            {!readOnly && <Button size="sm" variant="outline" onClick={addDNSRules}>补齐到草稿</Button>}
          </div>}
          {data && draft === null && extraInbounds.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            有 {extraInbounds.length} 个自定义入站被本机设置覆盖。
            <Button size="sm" variant="outline" disabled={stageInbounds.isPending} onClick={() => stageInbounds.mutate()}>复制到本机草稿…</Button>
          </div>}
          {(error || save.error) && <pre className="max-h-32 overflow-auto text-sm whitespace-pre-wrap text-destructive">{(error || save.error)?.message}</pre>}
          {data?.warnings && <pre className="max-h-24 overflow-auto text-xs whitespace-pre-wrap text-muted-foreground">{data.warnings}</pre>}
          {data && <textarea aria-label="sing-box JSON" readOnly={readOnly} value={content} onChange={e => setDraft(e.target.value)}
            wrap="off" spellCheck={false} autoCapitalize="off" autoComplete="off"
            className="min-h-0 w-full flex-1 resize-none rounded-lg border bg-muted/30 p-4 font-mono text-[13px] leading-5 [tab-size:2] outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />}
        </div>
        <DialogFooter className="border-t px-5 py-3">
          <Button className="mr-auto" variant="outline" disabled={!data} onClick={() => downloadJSON(device ? 'sing-box' : profile.title + (runtime ? '-runtime' : ''), content)}>
            {device ? '导出本机配置' : runtime ? '导出运行配置' : '导出原始配置'}
          </Button>
          <DialogClose render={<Button variant="outline" />}>关闭</DialogClose>
          {!readOnly && <Button disabled={!data || (!local && draft === null) || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}检查并保存
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
