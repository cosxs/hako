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
import { Spinner } from '@/components/ui/spinner'
import { useSave } from '@/hooks/use-save'
import { deleteItem } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { outboundUsers } from '@/lib/outbounds'
import { label, type Destination } from '@/lib/policy'
import type { Profile } from '@/lib/profile'

// deleting a group or a node: the groups listing it no longer do; one still
// used anywhere else is not deleted, and the dialog says where
export function DeleteOutboundDialog({
  profile,
  section,
  kind,
  onOpenChange,
}: {
  profile: Profile | undefined
  section: Destination | null
  kind: '策略组' | '节点' | '端点'
  onOpenChange: (open: boolean) => void
}) {
  const mutation = useSave(
    (target: Destination) => applyEdits(profile!, deleteItem(target)),
    (target) => '已删除 ' + label(target),
    () => onOpenChange(false),
    { failure: '无法删除 ' + (section ? label(section) : ''), outbounds: true },
  )

  const users = profile && section ? outboundUsers(profile, section) : { groups: [], blockers: [] }
  const blocked = users.blockers.length > 0
  const name = section ? label(section) : ''

  return (
    <AlertDialog open={!!section} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{blocked ? `不能删除${kind}「${name}」` : `删除${kind}「${name}」？`}</AlertDialogTitle>
          <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
            <p>
              {blocked
                ? '下面这些仍在使用它，请先改掉。'
                : users.groups.length
                  ? '下面的策略组列出了它，删除后会从中去掉。这一步不能撤销。'
                  : '这一步不能撤销。'}
            </p>
            {(blocked || users.groups.length > 0) && (
              <ul className="list-disc pl-5 text-foreground">
                {blocked ? users.blockers.map((text, index) => <li key={index}>{text}</li>) : users.groups.map((group) => <li key={group.id}>策略组：{label(group)}</li>)}
              </ul>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{blocked ? '知道了' : '取消'}</AlertDialogCancel>
          {!blocked && (
            <AlertDialogAction variant="destructive" disabled={mutation.isPending} onClick={() => section && mutation.mutate(section)}>
              {mutation.isPending && <Spinner />}
              删除
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
