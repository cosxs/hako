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
import type { Profile } from '@/lib/profile'
import { routeAction } from '@/lib/route-actions'
import { type RouteItem, ruleText } from '@/lib/rule-matches'
import { deleteRule, routeActionTarget } from '@/pages/rules/rules/config'

// a rule deleted, with its conditions
export function DeleteRuleDialog({
  profile,
  section,
  onOpenChange,
}: {
  profile: Profile
  section: RouteItem | null
  onOpenChange: (open: boolean) => void
}) {
  const mutation = useSave(
    (target: RouteItem) => deleteRule(profile, target),
    '已删除规则', () => onOpenChange(false), '无法删除规则',
  )

  const text = section ? ruleText(section) : null
  const action = section ? [routeAction(section), routeActionTarget(section)].filter(Boolean).join(' · ') : ''
  return (
    <AlertDialog open={!!section} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除这条规则？</AlertDialogTitle>
          <AlertDialogDescription className="break-all">
            {text && section && `${text.type} ${text.value} → ${action}。`}
            这一步不能撤销。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={mutation.isPending} onClick={() => section && mutation.mutate(section)}>
            {mutation.isPending && <Spinner />}
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
