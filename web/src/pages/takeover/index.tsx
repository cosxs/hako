import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LockKeyholeIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { SingBoxDocs } from '@/components/fields'
import { DeleteSectionDialog } from '@/components/section-table'
import { AddTile, Section, Tile } from '@/components/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { effectToast, statusQuery, untilApplied } from '@/lib/hako'
import { profileQuery } from '@/lib/policy'
import {
  deleteInbound, deviceQuery, editableInbound, inboundEnabled, inboundGroups, inboundLabel, saveInbound, setInboundEnabled,
  type Device, type Inbound, type InboundValues,
} from '@/lib/takeover'
import { InboundDialog } from '@/pages/takeover/inbound-dialog'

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

type Change =
  | { action: 'toggle'; section: Inbound; on: boolean }
  | { action: 'save'; snapshot: Device; section: Inbound | null; values: InboundValues }
  | { action: 'delete'; snapshot: Device; section: Inbound }

export function TakeoverPage() {
  const client = useQueryClient()
  const profile = useQuery(profileQuery)
  const device = useQuery(deviceQuery)
  const status = useQuery(statusQuery)
  // Keep the revision that supplied the draft, even after a background refetch.
  const [editor, setEditor] = useState<{ snapshot: Device; section: Inbound | null } | null>(null)
  const [deleting, setDeleting] = useState<{ snapshot: Device; section: Inbound } | null>(null)

  const mutation = useMutation({
    mutationFn: (change: Change) => untilApplied(async () => {
      if (!device.data) throw new Error('未读取到设备配置')
      if (change.action === 'toggle') {
        await setInboundEnabled(device.data, change.section, change.on)
        return `已${change.on ? '启用' : '停用'} ${inboundLabel(change.section)}`
      }
      if (change.action === 'delete') {
        await deleteInbound(change.snapshot, change.section)
        return `已删除 ${inboundLabel(change.section)}`
      }
      await saveInbound(change.snapshot, change.section, change.values)
      return `已${change.section ? '保存' : '添加'} ${change.values.tag.trim()}`
    }),
    onSuccess: ({ result, effect }) => {
      effectToast(result, effect)
      setEditor(null)
      setDeleting(null)
      return client.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const failure = profile.error ?? device.error
  if (failure) return <p role="alert" className="text-sm text-destructive">读取入站失败，{failure.message}</p>
  if (!device.data || !profile.data) return <Skeleton className="h-48 w-full rounded-xl" />

  const busy = mutation.isPending
  const snapshot = device.data
  const { builtin, custom } = inboundGroups(snapshot)

  const tile = (section: Inbound) => {
    const name = inboundLabel(section)
    const caption = names[section.value.type] ?? section.value.type
    const address = endpoint(section)
    const enabled = inboundEnabled(section)
    const editable = editableInbound(section)
    const pending = busy && mutation.variables?.section?.id === section.id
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
              onClick={() => mutation.mutate({ action: 'toggle', section, on: !enabled })}>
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
          onSave={(section, values) => mutation.mutate({ action: 'save', snapshot: editor.snapshot, section, values })}
          onClose={() => setEditor(null)} />
      )}
      <DeleteSectionDialog kind="入站" name={deleting ? inboundLabel(deleting.section) : ''} users={[]}
        open={!!deleting} pending={busy} onDelete={() => deleting && mutation.mutate({ action: 'delete', ...deleting })}
        onOpenChange={(open) => { if (!open && !busy) setDeleting(null) }} />
    </div>
  )
}
