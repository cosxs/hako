import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { applying, statusQuery, trackApplication } from '@/api/runtime'
import { request } from '@/api/client'

const phases = {
  stopped: '已停止', stopping: '正在停止', pending: '等待应用', checking: '正在检查',
  applying: '正在切换', recovering: '正在恢复', applied: '已生效', failed: '应用失败',
}
const errors: Record<string, string> = {
  revision_conflict: '另一处已修改配置。草稿已保留，重新读取后可编辑最新版本。',
  busy: '写入队列已满，请稍后重试。',
  invalid_field: '参数无效，请检查输入。',
  storage_error: '存储异常，请重新读取并确认保存结果。',
  snapshot_invalid: '读取到不完整的配置，请重新读取。',
  recovery_failed: '未能恢复完整配置，已暂停写入。',
  check_failed: '配置未通过 sing-box 检查。',
  not_ready: '新内核未能就绪。',
  interrupted: '内核切换中断。',
  procd_failed: '无法切换内核。',
  service_conflict: 'Hako 内核服务存在冲突。',
  core_unsupported: '请在插件设置中重试内核安装。',
  core_missing: '找不到 sing-box 内核。',
  restart_limit: '内核连续退出，已暂停自动重启。',
  input_changed: '配置已变化，请重新读取。',
  not_retryable: '当前版本无需重试。',
  tun_not_ready: 'TUN 接口尚未就绪。',
  dns_not_ready: 'DNS 的 TCP 或 UDP 监听尚未就绪。',
  tun_route_missing: 'TUN 策略路由不完整。',
  redirect_missing: '自动重定向规则缺失。',
  network_conflict: '接口、路由表或网络规则存在冲突。',
  policy_failed: '策略路由设置失败。',
  firewall_check: '防火墙预检失败。',
  firewall_apply: '防火墙更新失败。',
  mode_failed: '出站模式切换失败。',
}

// Only this observer owns the timer. Other status consumers share its data.
export function ApplyStatus() {
  const client = useQueryClient()
  const { data, isError } = useQuery({
    ...statusQuery,
    refetchInterval: ({ state }) => state.data?.core?.installing ? 2000 : applying(state.data) && !state.error ? 600 : 5000,
  })
  const retry = useMutation({
    mutationFn: () => data?.network?.error && data.apply_state !== 'failed'
      ? request('network_refresh')
      : request('apply_retry', { desired_generation: data?.desired_generation }),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => trackApplication(client),
  })
  if (isError) return <span role="status" className="text-xs text-muted-foreground">状态暂不可用</span>
  if (!data) return null
  if (data.core?.installing) return <span role="status" className="text-xs text-muted-foreground">正在安装 sing-box</span>
  const failure = data.error?.code || data.network?.error
  if (!failure && data.apply_state === 'stopped') return null
  return (
    <div role="status" className={failure ? 'flex items-center gap-2 text-xs text-destructive' : 'text-xs text-muted-foreground'}>
      <span>
        {failure ? (errors[failure] ?? failure) : phases[data.apply_state]}
        {data.desired_generation != null && !failure && ` · v${data.desired_generation}`}
        {failure && data.rollback === 'failed' && ' 上一版恢复失败。'}
        {failure && data.running && data.applied_generation != null && ` 仍在运行 v${data.applied_generation}`}
      </span>
      {failure && data.enabled && (
        <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate()}>重试</Button>
      )}
    </div>
  )
}
