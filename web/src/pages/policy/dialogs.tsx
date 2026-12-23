import { lazy, Suspense, type ReactNode } from 'react'

import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { GroupState } from '@/lib/groups'
import { isGroup, type OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { DeleteOutboundDialog } from '@/components/delete-outbound-dialog'
import { loaders } from '@/pages/policy/dialog-loaders'

const NodeDialog = lazy(() => loaders.node().then((module) => ({ default: module.NodeDialog })))
const GroupDialog = lazy(() => loaders.group().then((module) => ({ default: module.GroupDialog })))

export type OutboundEditorProps = {
  profile: Profile
  state?: GroupState
  section: OutboundItem | null
  copy: boolean
  onOpenChange: (open: boolean) => void
}

export type DialogState =
  | { action: 'add'; section: null }
  | { action: 'edit' | 'copy' | 'delete'; section: OutboundItem }
  | null

export function OutboundActions({ item, disabled, open, children }: {
  item: OutboundItem
  disabled: boolean
  open: (dialog: DialogState) => void
  children?: ReactNode
}) {
  const kind = isGroup(item) ? '策略组' : '节点'
  return (
    <>
      <DropdownMenuItem disabled={disabled} onClick={() => open({ action: 'edit', section: item })}>编辑{kind}…</DropdownMenuItem>
      <DropdownMenuItem disabled={disabled} onClick={() => open({ action: 'copy', section: item })}>创建副本</DropdownMenuItem>
      {children}
      <DropdownMenuItem variant="destructive" disabled={disabled && isGroup(item)} onClick={() => open({ action: 'delete', section: item })}>
        删除{kind}…
      </DropdownMenuItem>
    </>
  )
}

export function OutboundDialogs({ kind, profile, dialog, state, close }: {
  kind: '节点' | '策略组'
  profile?: Profile
  dialog: DialogState
  state?: GroupState
  close: () => void
}) {
  const onOpenChange = (open: boolean) => { if (!open) close() }
  const Editor = kind === '节点' ? NodeDialog : GroupDialog
  return (
    <>
      {dialog && dialog.action !== 'delete' && profile && (
        <Suspense>
          <Editor state={state} profile={profile} section={dialog.section} copy={dialog.action === 'copy'} onOpenChange={onOpenChange} />
        </Suspense>
      )}
      <DeleteOutboundDialog profile={profile} section={dialog?.action === 'delete' ? dialog.section : null} kind={kind} onOpenChange={onOpenChange} />
    </>
  )
}
