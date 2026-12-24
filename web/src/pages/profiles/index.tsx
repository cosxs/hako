import { useQuery } from '@tanstack/react-query'
import { CheckIcon, ChevronDownIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { useSave } from '@/hooks/use-save'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { profilesQuery, deleteProfile, switchProfile, refreshProfile, type ProfileEntry, type ProfileSummary } from '@/api/profiles'
import { importedTitle } from './files'
import type { Naming } from './name-dialog'
import type { DocumentType } from './document-dialog'

const NameDialog = lazy(() => import('./name-dialog').then(m => ({ default: m.NameDialog })))
const ViewDialog = lazy(() => import('./document-dialog').then(m => ({ default: m.ViewDialog })))

function describe(summary?: ProfileSummary) {
  if (!summary) return ''
  return [`${summary.rules} 条规则`, `${summary.nodes} 个节点`, summary.subscriptions && `${summary.subscriptions} 个订阅`].filter(Boolean).join('，')
}

// Selecting a row does not switch the active profile until Apply.
export function ProfilesPage() {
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

  const use = useSave(
    (profile: ProfileEntry) => switchProfile(profile.name, data!.revision),
    profile => '已选择 ' + profile.title,
    undefined, { outbounds: true, failure: '无法切换配置' },
  )
  const remove = useSave(
    (profile: ProfileEntry) => deleteProfile(profile.name, data!.revision),
    profile => '已删除 ' + profile.title,
    () => { setDeleting(null); setSelected(null) }, '无法删除配置',
  )
  const refresh = useSave(
    (profile: ProfileEntry) => refreshProfile(profile.name),
    '远程配置已更新', undefined, { background: true, outbounds: true, failure: '刷新失败' },
  )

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
      <div className="flex flex-col min-w-0">
        <Table className="table-fixed select-none">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead className="w-2/5">名称</TableHead>
              <TableHead className="w-20">来源</TableHead>
              <TableHead>描述</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.profiles.map((profile) => (
              <TableRow
                key={profile.name}
                tabIndex={0}
                data-state={chosen?.name === profile.name ? 'selected' : undefined}
                onClick={() => setSelected(profile.name)}
                onDoubleClick={() => setViewing({ profile, kind: 'raw' })}
              >
                <TableCell className="text-center">{profile.name === current && <CheckIcon className="mx-auto size-4" aria-label="使用中" />}</TableCell>
                <TableCell className="truncate">{profile.title}</TableCell>
                <TableCell>{profile.type === 'remote' ? '远程' : '本地'}</TableCell>
                <TableCell className="truncate text-muted-foreground">{describe(profile.summary)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center gap-1 border-t pt-3">
          <DropdownMenu>
            <DropdownMenuTrigger disabled={busy} render={<Button variant="outline" size="icon-sm" aria-label="新建配置" />}>
              <PlusIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => setNaming({ kind: 'create' })}>从默认模板新建</DropdownMenuItem>
                <DropdownMenuItem onClick={() => file.current?.click()}>导入 JSON 文件…</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setNaming({ kind: 'remote' })}>添加远程配置…</DropdownMenuItem>
              </DropdownMenuGroup>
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
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => chosen && setNaming({ kind: 'rename', profile: chosen })}>重命名…</DropdownMenuItem>
                <DropdownMenuItem onClick={() => chosen && setNaming({ kind: 'copy', profile: chosen })}>复制为本地配置…</DropdownMenuItem>
                {chosen?.type === 'remote' && <DropdownMenuItem onClick={() => refresh.mutate(chosen)}>更新远程配置</DropdownMenuItem>}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button className="ml-auto" variant="outline" size="sm" disabled={!current}
            onClick={() => setViewing({ profile: data.profiles.find(p => p.name === current)!, kind: 'site' })}>本机配置…</Button>
          <Input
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

      <Suspense fallback={null}>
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
      </Suspense>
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
