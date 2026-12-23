import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import { invalidateProfile, writeScope } from '@/api/cache'
import { addRemote, copyProfile, createProfile, importProfile, renameProfile, type ProfileEntry } from '@/api/profiles'
import { StackedField } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { reportWriteError } from '@/hooks/use-save'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'

export type Naming = { kind: 'remote' } | { kind: 'copy'; profile: ProfileEntry } | { kind: 'create' } | { kind: 'rename'; profile: ProfileEntry } | { kind: 'import'; content: string; title: string }

const NAMING = {
  copy: { heading: '复制为本地配置', action: '复制', done: '已复制' },
  remote: { heading: '添加远程配置', action: '下载并检查', done: '已添加' },
  create: { heading: '新建配置', action: '新建', done: '已新建' },
  rename: { heading: '重命名配置', action: '重命名', done: '已重命名为' },
  import: { heading: '导入配置', action: '导入', done: '已导入' },
}

// the title of a new profile, another title of one, or the title of one
// imported; done with the name of the profile, or none when cancelled
export function NameDialog({ revision, naming, titles, onDone }: { revision: string; naming: Naming; titles: string[]; onDone: (name?: string) => void }) {
  const queryClient = useQueryClient()
  const [url, setUrl] = useState('')
  const [hours, setHours] = useState('24')
  const [title, setTitle] = useState(naming.kind === 'rename' ? naming.profile.title : naming.kind === 'copy' ? naming.profile.title + ' 副本' : naming.kind === 'import' ? naming.title : '')
  const [touched, setTouched] = useState(false)
  const invalid = !title.trim() || titles.includes(title.trim())
  const text = NAMING[naming.kind]

  const save = useMutation({
    scope: naming.kind === 'remote' ? undefined : writeScope,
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
      onDone(name)
      return invalidateProfile(queryClient).catch(() => toast.warning('已保存，请刷新配置列表。'))
    },
    onError: (error: Error) => reportWriteError(queryClient, error, '无法' + text.action + '配置', () => onDone()),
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
