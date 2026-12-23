import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckIcon, ChevronDownIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { StackedField } from '@/components/fields'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  addRemote,
  copyProfile,
  createProfile,
  refreshProfile,
  deleteProfile,
  editProfile,
  sourceProfile,
  downloadJSON,
  importedTitle,
  importProfile,
  profilesQuery,
  renameProfile,
  switchProfile,
  viewProfile,
  type ProfileEntry,
  type ProfileSummary,
} from '@/lib/profiles'

// what a profile has, as Surge describes its profiles
function describe(summary?: ProfileSummary) {
  if (!summary) return ''
  return [`${summary.rules} 条规则`, `${summary.nodes} 个节点`, summary.subscriptions && `${summary.subscriptions} 个订阅`].filter(Boolean).join('，')
}

// a title asked for: a new profile's, another one, or an imported one's
type DocumentType = 'raw' | 'site' | 'runtime' | 'actual'
type Naming = { kind: 'remote' } | { kind: 'copy'; profile: ProfileEntry } | { kind: 'create' } | { kind: 'rename'; profile: ProfileEntry } | { kind: 'import'; content: string; title: string }

// the profiles as Surge lists them: the one in use checked, a click selects
// one, which the buttons below act on, and Apply switches to it
export function ProfilesPage() {
  const queryClient = useQueryClient()
  const { data, error } = useQuery(profilesQuery)
  const [selected, setSelected] = useState<string | null>(null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const [viewing, setViewing] = useState<{profile: ProfileEntry; kind: DocumentType} | null>(null)
  const [deleting, setDeleting] = useState<ProfileEntry | null>(null)
  const file = useRef<HTMLInputElement>(null)

  const failure = error?.message
  useEffect(() => {
    if (failure) toast.error(`读取配置文件失败：${failure}`, { id: 'profiles-error' })
  }, [failure])

  const current = data?.profile
  // the one in use is selected until another is
  const chosen = data?.profiles.find((profile) => profile.name === (selected ?? current)) ?? null

  const use = useMutation({
    mutationFn: (profile: ProfileEntry) => switchProfile(profile.name, data!.revision),
    onSuccess: (_, profile) => {
      toast.success('已选择 ' + profile.title)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error, profile) => toast.error(`无法切换到 ${profile.title}：${error.message}`),
  })

  const remove = useMutation({
    mutationFn: (profile: ProfileEntry) => deleteProfile(profile.name, data!.revision),
    onSuccess: (_, profile) => {
      toast.success(`已删除 ${profile.title}`)
      setDeleting(null)
      setSelected(null)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error, profile) => toast.error(`无法删除 ${profile.title}：${error.message}`),
  })

  const refresh = useMutation({
    mutationFn: (profile: ProfileEntry) => refreshProfile(profile.name),
    onSuccess: () => {
      toast.success('远程配置已更新')
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  // a file chosen to import, named by the title it has
  const pick = async (chosenFile: File) => {
    try {
      const content = (await chosenFile.text()).replace(/^\uFEFF/, '')
      setNaming({ kind: 'import', content, title: importedTitle(content, chosenFile.name) })
    } catch (error) {
      toast.error('无法读取 JSON：' + (error as Error).message)
    }
  }

  if (!data)
    return (
      <div className="flex w-full max-w-[840px] flex-col gap-3">
        <Skeleton className="h-60 w-full rounded-xl" />
      </div>
    )

  const busy = use.isPending || remove.isPending || refresh.isPending

  return (
    <div className="flex w-full max-w-[840px] flex-col gap-4">
      <div className="flex flex-col overflow-hidden rounded-xl border shadow-xs">
        <Table className="table-fixed select-none">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10" />
              <TableHead className="w-2/5">名称</TableHead>
              <TableHead className="w-20">来源</TableHead>
              <TableHead className="pr-4">描述</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.profiles.map((profile) => (
              <TableRow
                key={profile.name}
                tabIndex={0}
                data-state={chosen?.name === profile.name ? 'selected' : undefined}
                className="cursor-default"
                onClick={() => setSelected(profile.name)}
                onDoubleClick={() => setViewing({ profile, kind: 'raw' })}
              >
                <TableCell className="text-center">{profile.name === current && <CheckIcon className="mx-auto size-4" aria-label="使用中" />}</TableCell>
                <TableCell className="truncate">{profile.title}</TableCell>
                <TableCell>{profile.type === 'remote' ? '远程' : '本地'}</TableCell>
                <TableCell className="truncate pr-4 text-muted-foreground">{describe(profile.summary)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center gap-1 border-t bg-muted/50 px-3 py-2">
          <DropdownMenu>
            <DropdownMenuTrigger disabled={busy} render={<Button variant="outline" size="icon-sm" aria-label="新建配置" />}>
              <PlusIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => setNaming({ kind: 'create' })}>从默认模板新建</DropdownMenuItem>
              <DropdownMenuItem onClick={() => file.current?.click()}>导入 JSON 文件…</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setNaming({ kind: 'remote' })}>添加远程配置…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" size="icon-sm" aria-label="删除选中的配置" disabled={busy || !chosen || chosen.name === current}
            onClick={() => chosen && setDeleting(chosen)}>
            <MinusIcon />
          </Button>
          <Button className="ml-2" variant="outline" size="sm" disabled={!chosen}
            onClick={() => chosen && setViewing({ profile: chosen, kind: 'raw' })}>
            {chosen?.type === 'remote' ? '查看原始配置…' : '编辑配置…'}
          </Button>
          <Button variant="outline" size="sm" disabled={!chosen}
            onClick={() => chosen && setViewing({ profile: chosen, kind: 'runtime' })}>配置预览…</Button>
          {(
            <Button variant="outline" size="sm" disabled={!chosen}
              onClick={() => chosen && setViewing({ profile: chosen, kind: 'actual' })}>实际运行…</Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger disabled={!chosen || busy} render={<Button variant="outline" size="sm" />}>
              更多<ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => chosen && setNaming({ kind: 'rename', profile: chosen })}>重命名…</DropdownMenuItem>
              <DropdownMenuItem onClick={() => chosen && setNaming({ kind: 'copy', profile: chosen })}>复制为本地配置…</DropdownMenuItem>
              {chosen?.type === 'remote' && <DropdownMenuItem onClick={() => refresh.mutate(chosen)}>更新远程配置</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button className="ml-auto" variant="outline" size="sm" disabled={!current}
            onClick={() => setViewing({ profile: data.profiles.find(p => p.name === current)!, kind: 'site' })}>本机配置…</Button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json,text/plain"
            className="hidden"
            onChange={(event) => {
              const chosenFile = event.target.files?.[0]
              event.target.value = ''
              if (chosenFile) pick(chosenFile)
            }}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button disabled={busy || !chosen || chosen.name === current} onClick={() => chosen && use.mutate(chosen)}>
          {use.isPending && <Spinner />}
          应用
        </Button>
      </div>

      {naming && (
        <NameDialog
          naming={naming}
          revision={data.revision}
          titles={data.profiles.filter((profile) => naming.kind !== 'rename' || profile.name !== naming.profile.name).map((profile) => profile.title)}
          onDone={(name) => {
            if (name) setSelected(name)
            setNaming(null)
          }}
        />
      )}
      {viewing && <ViewDialog {...viewing} onOpenChange={(open) => !open && setViewing(null)} />}
      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除 {deleting?.title}？</AlertDialogTitle>
            <AlertDialogDescription>这份配置和它的订阅下载的节点都会删除，不能恢复。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
              {remove.isPending && <Spinner />}
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

const NAMING = {
  copy: { heading: '复制为本地配置', action: '复制', done: '已复制' },
  remote: { heading: '添加远程配置', action: '下载并检查', done: '已添加' },
  create: { heading: '新建配置', action: '新建', done: '已新建' },
  rename: { heading: '重命名配置', action: '重命名', done: '已重命名为' },
  import: { heading: '导入配置', action: '导入', done: '已导入' },
}

// the title of a new profile, another title of one, or the title of one
// imported; done with the name of the profile, or none when cancelled
function NameDialog({ revision, naming, titles, onDone }: { revision: string; naming: Naming; titles: string[]; onDone: (name?: string) => void }) {
  const queryClient = useQueryClient()
  const [url, setUrl] = useState('')
  const [hours, setHours] = useState('24')
  const [title, setTitle] = useState(naming.kind === 'rename' ? naming.profile.title : naming.kind === 'copy' ? naming.profile.title + ' 副本' : naming.kind === 'import' ? naming.title : '')
  const [touched, setTouched] = useState(false)
  const invalid = !title.trim() || titles.includes(title.trim())
  const text = NAMING[naming.kind]

  const save = useMutation({
    mutationFn: async () => {
      if (naming.kind === 'copy') return (await copyProfile(naming.profile.name, title, revision)).name
      if (naming.kind === 'remote') return (await addRemote(title, url.trim(), hours + 'h')).name
      if (naming.kind === 'create') return (await createProfile(title, revision)).name
      if (naming.kind === 'import') return (await importProfile(naming.content, title, revision)).name
      await renameProfile(naming.profile.name, title, revision)
      return naming.profile.name
    },
    onSuccess: (name) => {
      toast.success(`${text.done} ${title.trim()}`)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      onDone(name)
    },
    onError: (error: Error) => toast.error(`无法${text.action}配置：${error.message}`),
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onDone()}>
      <DialogContent className="sm:max-w-sm">
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            setTouched(true)
            if (!invalid) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{text.heading}</DialogTitle>
            <DialogDescription className="sr-only">配置名</DialogDescription>
          </DialogHeader>
          <StackedField label="配置名" htmlFor="profile-title">
            <Input id="profile-title" autoFocus value={title} aria-invalid={touched && invalid} onChange={(event) => setTitle(event.target.value)} />
          </StackedField>
          {naming.kind === 'remote' && <>
            <StackedField label="配置地址" htmlFor="profile-url">
              <Input id="profile-url" type="url" required placeholder="https://" value={url} onChange={e => setUrl(e.target.value)} />
            </StackedField>
            <StackedField label="更新间隔（小时，0 为手动）" htmlFor="profile-interval">
              <Input id="profile-interval" type="number" min="0" required value={hours} onChange={e => setHours(e.target.value)} />
            </StackedField>
          </>}
          {['import', 'remote'].includes(naming.kind) && <p className="text-muted-foreground text-sm">仅使用可信来源。本机会覆盖入站、日志、API 和缓存文件。其他服务、规则与路径随配置生效。</p>}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner />}
              {text.action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ViewDialog({ profile, kind, onOpenChange }: { profile: ProfileEntry; kind: DocumentType; onOpenChange: (open: boolean) => void }) {
  const [local, setLocal] = useState<{ content: string; revision: string; name: string } | null>(null)
  const client = useQueryClient()
  const runtime = kind === 'runtime' || kind === 'actual'
  const device = kind === 'site' || !!local
  const readOnly = runtime || (!device && profile.type === 'remote')
  const [draft, setDraft] = useState<string | null>(null)
  const { data, error, isPending } = useQuery({
    queryKey: ['hako', 'profile-view', profile.name, kind],
    queryFn: () => runtime ? viewProfile(profile.name, kind === 'actual') : sourceProfile(profile.name, kind === 'site'),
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
  const save = useMutation({
    mutationFn: async () => {
      importedTitle(content, '')
      return editProfile(device ? 'device' : 'raw', local?.name ?? profile.name, content, local?.revision ?? data?.revision)
    },
    onSuccess: () => {
      toast.success('已保存配置')
      client.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
  })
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
