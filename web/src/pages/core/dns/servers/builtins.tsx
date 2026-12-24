import { revalidateLogic, useForm } from '@tanstack/react-form'
import { PencilIcon } from 'lucide-react'
import { useState } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useSave } from '@/hooks/use-save'
import type { Item } from '@/lib/config'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { DnsAddressTags } from '@/pages/core/dns/servers/address-tags'
import { fakeipSchema, fakeipValues, saveFakeip, type FakeipValues } from '@/pages/core/dns/servers/config'
import { invalid } from '@/pages/core/form'

type Server = Item<'dns_server'>

export function BuiltinDnsServers({ profile, servers, onClose }: {
  profile: Profile
  servers: Server[]
  onClose: () => void
}) {
  const [opened, setOpened] = useState<{ section: Server | null } | null>(null)
  const closeDetails = () => setOpened(null)
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-[min(860px,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>内置 DNS 服务器</DialogTitle>
          <DialogDescription className="sr-only">查看当前配置中的内置 DNS 服务器。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto -mx-4 px-4">
          <div className="@container min-w-0">
            <Table aria-label="内置 DNS 服务器" className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[30%]">名称</TableHead>
                  <TableHead className="hidden w-28 @sm:table-cell">类型</TableHead>
                  <TableHead>服务器</TableHead>
                  <TableHead className="w-14 text-center @sm:w-16">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {servers.map(section => {
                  const { type } = section.value
                  const action = '编辑 ' + label(section)
                  return (
                    <TableRow key={section.id} onDoubleClick={() => setOpened({ section })}>
                      <TableCell title={label(section)} className="truncate">{label(section)}</TableCell>
                      <TableCell className="hidden @sm:table-cell">{type}</TableCell>
                      <TableCell><DnsAddressTags server={section.value} /></TableCell>
                      <TableCell className="text-center">
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={action} title={action} onClick={() => setOpened({ section })}>
                          <PencilIcon className="text-muted-foreground" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
                {!servers.length && <TableRow><TableCell colSpan={4} className="h-20 text-center text-muted-foreground">暂无内置 DNS 服务器</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
        </div>
        <DialogFooter>
          {!servers.some(s => s.value.type === 'fakeip') && (
            <Button type="button" variant="outline" onClick={() => setOpened({ section: null })}>添加 FakeIP 服务器</Button>
          )}
          <DialogClose render={<Button type="button" variant="outline" />}>关闭</DialogClose>
        </DialogFooter>
        {opened && <FakeipDialog profile={profile} section={opened.section} onClose={closeDetails} />}
      </DialogContent>
    </Dialog>
  )
}

function FakeipDialog({ profile: initial, section, onClose }: { profile: Profile; section: Server | null; onClose: () => void }) {
  const [profile] = useState(initial)
  const save = useSave(
    (next: FakeipValues) => saveFakeip(profile, section, next),
    section ? '已保存 FakeIP 服务器' : '已添加 FakeIP 服务器', onClose,
  )
  const form = useForm({
    defaultValues: fakeipValues(section),
    validationLogic: revalidateLogic(),
    validators: { onDynamic: fakeipSchema(profile, section) },
    onSubmit: ({ value }) => save.mutate(value),
  })
  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <form noValidate className="flex min-w-0 flex-col gap-5" onSubmit={e => { e.preventDefault(); form.handleSubmit() }}>
          <DialogHeader>
            <DialogTitle>{section ? '编辑 FakeIP 服务器' : '添加 FakeIP 服务器'}</DialogTitle>
            <DialogDescription className="sr-only">保存后由后台检查并应用。</DialogDescription>
          </DialogHeader>
          <FieldSection title="FakeIP" action={<SingBoxDocs page="dns/server/fakeip" />}>
            <OptionField id="dns-server-type" label="type" value="fakeip" choices={{ fakeip: 'fakeip' }}
              inputProps={{ disabled: true }} invalid={false} onChange={() => {}} />
            {(['tag', 'inet4_range', 'inet6_range'] as const).map(name => (
              <form.Field key={name} name={name}>
                {field => (
                  <OptionField id={'dns-' + name} label={name}
                    value={field.state.value} invalid={invalid(field.state.meta)} error={field.state.meta.errors[0]?.message}
                    onChange={next => field.handleChange(String(next))} />
                )}
              </form.Field>
            ))}
          </FieldSection>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" disabled={save.isPending} />}>取消</DialogClose>
            <Button type="submit" disabled={save.isPending}>{save.isPending && <Spinner />}保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
