import { useMutation, useQuery } from '@tanstack/react-query'
import { ExternalLinkIcon, RefreshCwIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { FieldRow, FieldSection, SingBoxDocs } from '@/components/fields'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { label, type EndpointItem } from '@/lib/policy'
import { requestAuth, tailscaleStatus, type AuthAction } from '@/pages/endpoints/tailscale/session'

const states: Record<string, string> = {
  NeedsLogin: '等待登录', NeedsMachineAuth: '等待设备审批', Running: '已连接', Starting: '正在连接',
  Stopped: '已停止', NoState: '正在初始化', InUseOtherUser: '其他用户正在使用',
}

export function SessionDialog({ profile, section, onClose }: {
  profile: string
  section: EndpointItem
  onClose: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const status = useQuery({
    queryKey: ['hako', 'tailscale-status', profile, section.id],
    queryFn: ({ signal }) => tailscaleStatus(profile, section.id, signal),
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state: { data, error } }) => {
      if (error || !data || data.unavailable) return false
      return data.auth_url || data.state !== 'Running' ? 3000 : 15000
    },
  })
  const auth = useMutation({
    mutationFn: (action: AuthAction) => requestAuth(profile, section.id, action),
    onSuccess: async (result, action) => {
      const next = await status.refetch()
      if (action === 'logout') toast.success('已退出 Tailscale')
      else if (result === 'done') toast.success('已完成 Tailscale 认证')
      else if (!next.error && !next.data?.auth_url && next.data?.state !== 'Running') toast.info('已请求登录，请等待内核返回链接')
    },
    onError: (error: Error) => toast.error(error.message),
  })
  const data = status.data
  const active = data?.state === 'Running'
  const error = status.error?.message
  const url = !error && data?.auth_url
  const keyAuth = data?.key_auth || !!section.value.auth_key
  const busy = auth.isPending
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent className="sm:max-w-[480px]" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="truncate pr-7">登录与状态 · {label(section)}</DialogTitle>
          <DialogDescription className="sr-only">通过本机 sing-box API 管理 Tailscale 登录。</DialogDescription>
        </DialogHeader>
        {status.isPending ? <Spinner className="mx-auto my-6" />
          : error ? <p role="alert" className="text-sm text-destructive">{error}</p>
            : data?.unavailable === 'api' ? (
              <p className="text-sm">请先在「内核设置 → sing-box API」配置本机监听地址和端口。使用 auth_key 登录无需开启 API。</p>
            ) : data?.unavailable === 'stopped' ? (
              <p className="text-sm">请先启动 Hako 服务。</p>
            ) : data && (
              <FieldSection title="Tailscale" action={<SingBoxDocs page="endpoint/tailscale" />}>
                <FieldRow label="连接状态"><span className="text-sm">{states[data.state!] ?? data.state}</span></FieldRow>
                {data.network && <FieldRow label="网络"><span className="break-all text-sm">{data.network}</span></FieldRow>}
                <FieldRow label="认证方式"><span className="text-sm">{keyAuth ? 'auth_key' : '浏览器登录'}</span></FieldRow>
                {!keyAuth && url && (
                  <FieldRow label="登录链接">
                    <a href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'sm' })}>
                      登录 Tailscale <ExternalLinkIcon />
                    </a>
                  </FieldRow>
                )}
              </FieldSection>
            )}
        <DialogFooter className="flex-row flex-wrap items-center justify-end gap-2">
          <Button type="button" size="icon" variant="outline" aria-label="刷新状态" disabled={busy || status.isFetching}
            className="mr-auto" onClick={() => status.refetch()}>{status.isFetching ? <Spinner /> : <RefreshCwIcon />}</Button>
          {!error && data?.state && (
            <>
              {active && <Button type="button" variant="destructive" disabled={busy} onClick={() => setConfirm(true)}>退出登录</Button>}
              {!keyAuth && !url && data.state !== 'NeedsMachineAuth' && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => auth.mutate('reauthenticate')}>
                  {busy && <Spinner />}{active ? '重新认证' : '获取登录链接'}
                </Button>
              )}
            </>
          )}
          <DialogClose render={<Button type="button" disabled={busy} />}>关闭</DialogClose>
        </DialogFooter>
        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>退出「{label(section)}」的 Tailscale 登录？</AlertDialogTitle>
              <AlertDialogDescription>
                当前端点的网络连接将中断，端点配置会保留。{keyAuth && '配置中的 auth_key 仍会保留。'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction variant="destructive" disabled={busy} onClick={() => {
                setConfirm(false)
                auth.mutate('logout')
              }}>退出登录</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
