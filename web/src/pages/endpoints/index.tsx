import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'

import { DeleteOutboundDialog } from '@/components/delete-outbound-dialog'
import { SingBoxDocs } from '@/components/fields'
import { AddTile, Section, Tile, TileStatus } from '@/components/layout/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useSave } from '@/hooks/use-save'
import { list, setExtra } from '@/lib/config'
import { applyEdits, profileQuery } from '@/api/config'
import { statusQuery } from '@/api/runtime'
import { ENDPOINT_TYPES, label, type EndpointItem, type EndpointType } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { SessionDialog } from '@/pages/endpoints/tailscale/session-dialog'

const EndpointDialog = lazy(() => import('@/pages/endpoints/dialog').then(m => ({ default: m.EndpointDialog })))

type Target = { profile: Profile; section: EndpointItem }

export function EndpointsPage() {
  const { data: profile, error } = useQuery(profileQuery)
  const status = useQuery(statusQuery)
  const [editor, setEditor] = useState<{ profile: Profile; section: EndpointItem | null } | null>(null)
  const [session, setSession] = useState<Target | null>(null)
  const [deleting, setDeleting] = useState<Target | null>(null)
  const toggle = useSave(
    ({ profile, section }: Target) => applyEdits(profile, setExtra(section, { enabled: !section.extra.enabled })),
    ({ section }) => (section.extra.enabled ? '已停用 ' : '已启用 ') + label(section),
    undefined, { outbounds: true },
  )
  if (error) return <p role="alert" className="text-sm text-destructive">读取端点失败，{error.message}</p>
  if (!profile) return <Skeleton className="h-48 w-full rounded-xl" />

  return (
    <>
      <Section title="端点" action={<SingBoxDocs page="endpoint" />}>
        {profile.endpoints.map(section => {
          const { type, address } = section.value
          const editable = Object.hasOwn(ENDPOINT_TYPES, type)
          const target = { profile, section }
          const enabled = section.extra.enabled
          const addresses = type === 'wireguard' ? list(address).join(' · ')
            : type === 'tailscale' ? section.value.hostname || '系统主机名' : '原生配置'
          return (
            <Tile key={section.id} caption={editable ? ENDPOINT_TYPES[type as EndpointType] : type} name={label(section)}
              status={<TileStatus enabled={enabled} stopped={status.data?.running === false}
                pending={toggle.isPending && toggle.variables.section.id === section.id} />}
              foot={<span className="truncate font-mono text-[13px]" title={addresses}>{addresses}</span>}>
              {editable && (
                <>
                  <DropdownMenuItem disabled={toggle.isPending} onClick={() => setEditor(target)}>编辑端点…</DropdownMenuItem>
                  {type === 'tailscale' && (
                    <DropdownMenuItem disabled={toggle.isPending || !enabled} onClick={() => setSession(target)}>登录与状态…</DropdownMenuItem>
                  )}
                  <DropdownMenuItem disabled={toggle.isPending} onClick={() => toggle.mutate(target)}>
                    {enabled ? '停用端点' : '启用端点'}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={toggle.isPending} onClick={() => setDeleting(target)}>删除端点…</DropdownMenuItem>
                </>
              )}
            </Tile>
          )
        })}
        <AddTile label="添加端点" showLabel onClick={toggle.isPending ? undefined : () => setEditor({ profile, section: null })} />
      </Section>
      {session && <SessionDialog profile={session.profile.name} section={session.section} onClose={() => setSession(null)} />}
      {editor && <Suspense fallback={null}><EndpointDialog {...editor} onClose={() => setEditor(null)} /></Suspense>}
      <DeleteOutboundDialog kind="端点" profile={deleting?.profile} section={deleting?.section ?? null}
        onOpenChange={open => { if (!open) setDeleting(null) }} />
    </>
  )
}
