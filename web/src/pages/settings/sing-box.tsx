import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { coreInstall, statusQuery } from '@/api/runtime'
import { FieldRow, FieldSection } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'

const failures: Record<string, string> = {
  download_failed: '下载或校验失败',
  check_failed: '当前配置未通过检查',
  storage_error: '内核写入失败',
  no_space: '存储空间不足',
  busy: '安装任务未结束',
}

export function SingBoxSection() {
  const client = useQueryClient()
  const { data } = useQuery(statusQuery)
  const install = useMutation({
    mutationFn: coreInstall,
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => client.invalidateQueries({ queryKey: statusQuery.queryKey }),
  })
  if (!data) return <Skeleton className="h-28 w-full rounded-lg" />

  const core = data.core
  const busy = core.installing || install.isPending
  const ready = core.installed && core.supported !== false
  const error = core.install_error && (failures[core.install_error] ?? '安装失败')
  const state = busy ? '正在安装' : error || (ready ? '已安装' : core.installed ? '版本过低' : '未安装')

  return (
    <FieldSection title="sing-box">
      <FieldRow label="版本" wide>
        <span className="font-mono text-[13px]">{core.version || '—'}</span>
      </FieldRow>
      <FieldRow label="架构" wide>
        <span className="font-mono text-[13px]">{core.arch || '—'}</span>
      </FieldRow>
      <FieldRow label="状态" wide>
        <div className="flex items-center justify-between gap-2">
          <span role="status" className={!busy && error ? 'text-destructive' : undefined}>{state}</span>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => install.mutate()}>
            {busy && <Spinner />}
            {ready && !error ? '重新安装' : '重试安装'}
          </Button>
        </div>
      </FieldRow>
    </FieldSection>
  )
}
