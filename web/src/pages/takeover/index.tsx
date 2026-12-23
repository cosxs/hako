import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'

import { SingBoxDocs } from '@/components/fields'
import { DeleteSectionDialog } from '@/components/tables/section-table'
import { AddTile, Section, Tile, TileStatus } from '@/components/layout/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useSave } from '@/hooks/use-save'
import { readInboundUsers, profileQuery } from '@/api/config'
import { statusQuery } from '@/api/runtime'
import { editableInbound, inboundEnabled, inboundGroups, inboundLabel, setInboundEnabled, type Device, type Inbound } from '@/lib/inbounds/device'
import { deleteInbound, saveInbound, validateActivation, type InboundValues } from '@/lib/inbounds/config'

const InboundDialog = lazy(() => import('@/pages/takeover/inbound-dialog').then(m => ({ default: m.InboundDialog })))

const names: Record<string, string> = { tun: 'TUN', tproxy: 'TProxy', direct: 'Direct', mixed: 'Mixed' }

function endpoint({ value: section }: Inbound) {
  if (section.type === 'tun') return String(section.interface_name || '自动分配接口')
  const address = String(section.listen || '::')
  if (!section.listen_port) return address
  const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address
  return `${host}:${section.listen_port}`
}

type Target = { snapshot: Device; section: Inbound }

export function TakeoverPage() {
  const profile = useQuery(profileQuery)
  const status = useQuery(statusQuery)
  // Retain the snapshot the user actually opened through background refreshes.
  const [editor, setEditor] = useState<{ snapshot: Device; section: Inbound | null } | null>(null)
  const [deleting, setDeleting] = useState<Target | null>(null)
  const references = useQuery({
    queryKey: ['hako', 'inbound-users', deleting?.section.id, deleting?.snapshot.revision],
    enabled: !!deleting,
    queryFn: ({ signal }) => readInboundUsers(deleting!.section.id, signal),
    gcTime: 0,
    retry: false,
  })
  const toggle = useSave(
    ({ snapshot, section, on }: Target & { on: boolean }) => {
      if (on) validateActivation(snapshot, section)
      return setInboundEnabled(snapshot, section, on)
    },
    ({ section, on }) => (on ? '已启用 ' : '已停用 ') + inboundLabel(section),
  )
  const save = useSave(
    (values: InboundValues) => saveInbound(editor!.snapshot, editor!.section, values),
    values => (editor?.section ? '已保存 ' : '已添加 ') + values.tag.trim(),
    () => setEditor(null),
  )
  const remove = useSave(
    ({ snapshot, section }: Target) => deleteInbound(snapshot, section),
    ({ section }) => '已删除 ' + inboundLabel(section),
    () => setDeleting(null), '删除失败',
  )

  const failure = profile.error
  if (failure) return <p role="alert" className="text-sm text-destructive">读取入站失败，{failure.message}</p>
  if (!profile.data) return <Skeleton className="h-48 w-full rounded-xl" />

  const busy = save.isPending || toggle.isPending || remove.isPending
  const snapshot = { items: profile.data.inbounds, revision: profile.data.revision }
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
        status={<TileStatus enabled={enabled} stopped={status.data?.running === false} pending={pending} managed={!editable} />}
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
        <Suspense fallback={null}>
          <InboundDialog section={editor.section} device={editor.snapshot} profile={profile.data} pending={busy}
            onSave={values => save.mutate(values)}
            onClose={() => setEditor(null)} />
        </Suspense>
      )}
      <DeleteSectionDialog kind="入站" name={deleting ? inboundLabel(deleting.section) : ''} users={references.data ?? []}
        referenceStatus={references.isPending ? '正在检查引用…' : references.error?.message}
        open={!!deleting} pending={busy} onDelete={() => deleting && remove.mutate(deleting)}
        onOpenChange={(open) => { if (!open && !busy) setDeleting(null) }} />
    </div>
  )
}
