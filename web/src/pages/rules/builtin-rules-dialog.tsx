import { PencilIcon, RotateCcwIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

type BuiltinRow = {
  id: string
  enabled: boolean
  summary: string
  parameter?: string
  action: string
  target: string
  comment: string
  onEdit?: () => void
}

export function BuiltinRulesDialog({ kind, builtin, count, defaultCount, problem, pending, onRestore, onClose, children }: {
  kind: 'dns' | 'route'
  builtin: BuiltinRow[]
  count: number | null
  defaultCount: number
  problem?: string
  pending: boolean
  onRestore: () => void
  onClose: () => void
  children?: ReactNode
}) {
  const [confirm, setConfirm] = useState(false)
  const route = kind === 'route'
  const name = route ? '路由规则' : ' DNS 规则'
  const title = `内置${name}`
  const disabled = !defaultCount || !!problem || pending
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[860px]">
        <DialogHeader className="px-6 pt-5 pb-4">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">查看当前配置中的{title}。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">
          <div className="@container overflow-hidden rounded-xl border shadow-xs">
            <Table aria-label={title} className={route ? 'min-w-[480px] table-fixed' : 'min-w-[370px] table-fixed'}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">匹配条件</TableHead>
                  {route && <TableHead className="w-20 @2xl:w-36">参数</TableHead>}
                  <TableHead className={route ? 'w-30 @2xl:w-36' : 'w-30'}>动作</TableHead>
                  <TableHead className={route ? 'w-20 @2xl:w-32' : 'w-20 @2xl:w-24'}>{route ? '出站' : '服务器'}</TableHead>
                  <TableHead className={route ? 'w-24 @2xl:w-40' : 'hidden w-48 @2xl:table-cell'}>注释</TableHead>
                  {!route && <TableHead className="w-16 text-center">操作</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {!builtin.length && (
                  <TableRow><TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                    {count == null ? `无法读取当前${name}` : `暂无${title}`}
                  </TableCell></TableRow>
                )}
                {builtin.map(({ id, summary, parameter, action, target, comment, enabled, onEdit }) => (
                  <TableRow key={id} className={enabled ? undefined : 'text-muted-foreground'}>
                    <TableCell className="pl-4">
                      <div title={summary} className="truncate font-mono text-[13px]">{summary}</div>
                      {!route && comment && <div className="mt-1 truncate text-xs text-muted-foreground @2xl:hidden">{comment}</div>}
                    </TableCell>
                    {route && <TableCell title={parameter} className="truncate font-mono text-[13px]">{parameter || '—'}</TableCell>}
                    <TableCell className="font-mono text-[13px]">{action}</TableCell>
                    <TableCell title={target} className="truncate font-mono text-[13px]">{target || '—'}</TableCell>
                    <TableCell title={comment} className={route ? 'truncate py-3.5 pr-4 text-muted-foreground' : 'hidden truncate text-muted-foreground @2xl:table-cell'}>{comment}</TableCell>
                    {!route && (
                      <TableCell className="text-center">
                        <Button type="button" variant="ghost" size="icon-sm" disabled={pending}
                          aria-label={`编辑${title} ${comment || summary}`} onClick={onEdit}>
                          <PencilIcon className="text-muted-foreground" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {problem && <p role="alert" className="mt-3 text-sm text-destructive">暂时无法恢复。{problem}</p>}
        </div>
        <DialogFooter className="border-t px-6 py-3.5">
          <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>关闭</DialogClose>
          <Button type="button" disabled={disabled} onClick={() => setConfirm(true)}>
            <RotateCcwIcon /> 恢复默认规则
          </Button>
        </DialogFooter>
        {children}
        <AlertDialog open={confirm} onOpenChange={(open) => !pending && setConfirm(open)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>恢复默认{name}？</AlertDialogTitle>
              <AlertDialogDescription>
                将用默认模板中的 {defaultCount} 条规则替换当前配置的全部{name}{count != null && `（共 ${count} 条）`}，包括自定义和已停用的规则。此操作无法撤销。
              </AlertDialogDescription>
              <p className="text-sm text-muted-foreground">{route ? '国内域名和国内 IP 直连规则也会恢复到自定义列表。路由基础设置、规则集、出站和 DNS 规则保持不变。' : 'DNS 服务器、基础设置、FakeIP 地址段和路由规则保持不变。'}</p>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
              <AlertDialogAction variant="destructive" disabled={disabled} onClick={onRestore}>
                {pending && <Spinner />}确认恢复
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
