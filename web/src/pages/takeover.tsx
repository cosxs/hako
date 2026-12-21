import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LockKeyholeIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { AddTile, Section, Tile } from '@/components/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { effectToast, statusQuery, untilApplied } from '@/lib/hako'
import { label, profileQuery } from '@/lib/policy'
import {
  deleteInbound, deviceQuery, editableInbound, inboundEnabled, inboundGroups, saveInbound, setInboundEnabled,
  type Inbound, type InboundValues,
} from '@/lib/takeover'
import type { ConfigSection } from '@/lib/config'
import { DeleteSectionDialog, SingBoxDocs } from '@/pages/core/fields'
import { InboundDialog } from '@/pages/inbound-dialog'

const names: Record<string, string> = { tun: 'TUN', tproxy: 'TProxy', direct: 'Direct', mixed: 'Mixed' }

function endpoint(section: ConfigSection) {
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
  const description = managed ? `${state}，由 Hako 自动管理` : state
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
  | { action: 'save'; section: Inbound | null; values: InboundValues }
  | { action: 'delete'; section: Inbound }

export function TakeoverPage() {
  const client = useQueryClient()
  const profile = useQuery(profileQuery)
  const device = useQuery(deviceQuery)
  const status = useQuery(statusQuery)
  const [editor, setEditor] = useState<{ section: Inbound | null } | null>(null)
  const [deleting, setDeleting] = useState<Inbound | null>(null)

  const mutation = useMutation({
    mutationFn: (change: Change) => untilApplied(async () => {
      if (!device.data) throw new Error('未读取到设备配置')
      if (change.action === 'toggle') {
        await setInboundEnabled(device.data, change.section, change.on)
        return `已${change.on ? '启用' : '停用'} ${label(change.section)}`
      }
      if (change.action === 'delete') {
        await deleteInbound(change.section)
        return `已删除 ${label(change.section)}`
      }
      await saveInbound(device.data, change.section, change.values)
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
  const { builtin, custom } = inboundGroups(device.data)

  const tile = (section: ConfigSection) => {
    const name = label(section)
    const caption = names[String(section.type)] ?? String(section.type)
    const address = endpoint(section)
    const enabled = inboundEnabled(section)
    const editable = editableInbound(section)
    const pending = busy && mutation.variables?.section?.['.name'] === section['.name']
    // A transparent inbound is replaced by enabling its counterpart. Mixed
    // listeners are independent and can be stopped individually.
    const switchTo = enabled && section.type !== 'mixed'
      ? builtin.find((other) => other.type !== section.type && editableInbound(other))
      : section
    return (
      <Tile
        key={section['.name']}
        caption={caption}
        name={name}
        status={<InboundStatus enabled={enabled} stopped={status.data?.running === false} pending={pending} managed={!editable} />}
        foot={<span title={address} className="truncate font-mono text-[13px] text-foreground">{address}</span>}
      >
        {editable && (
          <>
            <DropdownMenuItem disabled={busy} onClick={() => setEditor({ section })}>编辑入站…</DropdownMenuItem>
            {switchTo && editableInbound(switchTo) && (
              <DropdownMenuItem
                disabled={busy}
                onClick={() => mutation.mutate({ action: 'toggle', section: switchTo, on: switchTo !== section || !enabled })}
              >
                {switchTo !== section ? `切换至 ${names[switchTo.type]}` : enabled ? '停用入站' : '启用入站'}
              </DropdownMenuItem>
            )}
            {section.type === 'mixed' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => setDeleting(section)}>删除入站…</DropdownMenuItem>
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
        <AddTile label="添加入站" showLabel onClick={busy ? undefined : () => setEditor({ section: null })} />
      </Section>
      {editor && (
        <InboundDialog {...editor} device={device.data} profile={profile.data} pending={busy}
          onSave={(section, values) => mutation.mutate({ action: 'save', section, values })}
          onClose={() => setEditor(null)} />
      )}
      <DeleteSectionDialog kind="入站" name={deleting ? label(deleting) : ''} users={[]}
        open={!!deleting} pending={busy} onDelete={() => deleting && mutation.mutate({ action: 'delete', section: deleting })}
        onOpenChange={(open) => { if (!open && !busy) setDeleting(null) }} />
    </div>
  )
}
