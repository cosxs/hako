import { useQuery } from '@tanstack/react-query'
import { LockKeyholeIcon } from 'lucide-react'
import { useState } from 'react'

import { SingBoxDocs } from '@/components/fields'
import { DeleteSectionDialog } from '@/components/section-table'
import { AddTile, Section, Tile } from '@/components/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useSave } from '@/hooks/use-save'
import { readInboundUsers } from '@/lib/config'
import { statusQuery } from '@/lib/hako'
import { profileQuery } from '@/lib/policy'
import { deviceQuery, editableInbound, inboundEnabled, inboundGroups, inboundLabel, type Device, type Inbound } from '@/lib/takeover'
import { deleteInbound, saveInbound, type InboundValues } from '@/pages/takeover/config'
import { InboundDialog } from '@/pages/takeover/inbound-dialog'
import { useInboundToggle } from '@/pages/takeover/use-toggle'

const names: Record<string, string> = { tun: 'TUN', tproxy: 'TProxy', direct: 'Direct', mixed: 'Mixed' }

function endpoint({ value: section }: Inbound) {
  if (section.type === 'tun') return String(section.interface_name || '自动分配接口')
  const address = String(section.listen || '::')
  if (!section.listen_port) return address
  const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address
  return `${host}:${section.listen_port}`
}

function InboundStatus({ enabled, stopped, pending, managed }: {
  enabled: boolean
  stopped: boolean
  pending: boolean
  managed: boolean
}) {
  if (pending) return <Spinner className="size-3.5" />
  const state = !enabled ? '已停用' : stopped ? '服务未运行' : '已启用'
  const description = managed ? `${state}，通过本机配置管理` : state
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" title={description}>
      {managed && <LockKeyholeIcon className="size-3.5" aria-hidden="true" />}
      <span className={`size-2 rounded-full ${!enabled ? 'border border-muted-foreground/60' : stopped ? 'bg-warning' : 'bg-success'}`} />
      <span className="sr-only">{description}</span>
    </span>
  )
}

type Target = { snapshot: Device; section: Inbound }

export function TakeoverPage() {
  const profile = useQuery(profileQuery)
  const device = useQuery(deviceQuery)
  const status = useQuery(statusQuery)
  // Retain the snapshot the user actually opened through background refreshes.
  const [editor, setEditor] = useState<{ snapshot: Device; section: Inbound | null } | null>(null)
  const [deleting, setDeleting] = useState<Target | null>(null)
  const references = useQuery({
    queryKey: ['hako', 'inbound-users', deleting?.section.id, deleting?.snapshot.revision],
    enabled: !!deleting,
    queryFn: () => readInboundUsers(deleting!.section.id),
    gcTime: 0,
    retry: false,
  })
  const toggle = useInboundToggle()
  const save = useSave(
    (values: InboundValues) => saveInbound(editor!.snapshot, editor!.section, values),
    values => (editor?.section ? '已保存 ' : '已添加 ') + values.tag.trim(),
    () => setEditor(null), { inbounds: true },
  )
  const remove = useSave(
    ({ snapshot, section }: Target) => deleteInbound(snapshot, section),
    ({ section }) => '已删除 ' + inboundLabel(section),
    () => setDeleting(null), { inbounds: true, failure: '删除失败' },
  )

  const failure = profile.error ?? device.error
  if (failure) return <p role="alert" className="text-sm text-destructive">读取入站失败，{failure.message}</p>
  if (!device.data || !profile.data) return <Skeleton className="h-48 w-full rounded-xl" />

  const busy = save.isPending || toggle.isPending || remove.isPending
  const snapshot = device.data
  const { builtin, custom } = inboundGroups(snapshot)

  const tile = (section: Inbound) => {
    const name = inboundLabel(section)
    const caption = names[section.value.type] ?? section.value.type
    const address = endpoint(section)
    const enabled = inboundEnabled(section)
    const editable = editableInbound(section)
    const pending = (toggle.isPending && toggle.variables.section.id === section.id)
      || (save.isPending && editor?.section?.id === section.id) || (remove.isPending && deleting?.section.id === section.id)
    return (
      <Tile
        key={section.id}
        caption={caption}
        name={name}
        status={<InboundStatus enabled={enabled} stopped={status.data?.running === false} pending={pending} managed={!editable} />}
        foot={<span title={address} className="truncate font-mono text-[13px] text-foreground">{address}</span>}
      >
        {editable && (
          <>
            <DropdownMenuItem disabled={busy} onClick={() => setEditor({ snapshot, section })}>编辑入站…</DropdownMenuItem>
            <DropdownMenuItem disabled={busy}
              onClick={() => toggle.mutate({ snapshot, section, on: !enabled })}>
              {enabled ? '停用入站' : '启用入站'}
            </DropdownMenuItem>
            {section.value.type !== 'tun' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => setDeleting({ snapshot, section })}>删除入站…</DropdownMenuItem>
              </>
            )}
          </>
        )}
      </Tile>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-9">
      <Section title="内置入站" action={<SingBoxDocs page="inbound" />}>
        {builtin.map(tile)}
      </Section>
      <Section title="自定义入站">
        {custom.map(tile)}
        <AddTile label="添加入站" showLabel onClick={busy ? undefined : () => setEditor({ snapshot, section: null })} />
      </Section>
      {editor && (
        <InboundDialog section={editor.section} device={editor.snapshot} profile={profile.data} pending={busy}
          onSave={values => save.mutate(values)}
          onClose={() => setEditor(null)} />
      )}
      <DeleteSectionDialog kind="入站" name={deleting ? inboundLabel(deleting.section) : ''} users={references.data ?? []}
        referenceStatus={references.isPending ? '正在检查引用…' : references.error?.message}
        open={!!deleting} pending={busy} onDelete={() => deleting && remove.mutate(deleting)}
        onOpenChange={(open) => { if (!open && !busy) setDeleting(null) }} />
    </div>
  )
}
