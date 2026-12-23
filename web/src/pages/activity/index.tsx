import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { RefreshCwIcon } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { toast } from 'sonner'

import { useSave } from '@/hooks/use-save'
import { Badge } from '@/components/reui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { control, externalIpQuery, latencyQuery, modeName, overviewQuery, statusQuery, trafficQuery } from '@/api/runtime'
import { cn } from '@/lib/utils'

import { Figure } from './figure'
import { ModeSwitch } from './mode-switch'
import { SpeedCard } from './speed-card'

// how long sing-box has run, in days, hours and minutes
function uptimeText(seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return [days && `${days} 天`, (days || hours) && `${hours} 小时`, `${minutes} 分钟`].filter(Boolean).join(' ')
}

const PROTOCOLS: Record<string, string> = { pppoe: 'PPPoE', dhcp: 'DHCP', dhcpv6: 'DHCPv6', static: '静态地址' }

type Action = 'start' | 'stop' | 'reload' | 'enable'

const DONE: Record<Action, string> = { start: '正在启动', stop: '正在停止', reload: '正在重载', enable: '已启用，正在启动' }

function Rows({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] items-center gap-x-8 gap-y-3 text-sm">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function ms(value: number | null | undefined) {
  return value == null ? '-' : String(value)
}

// Network, rates and connections of the running proxy.
export function ActivityPage() {
  const { data, error } = useQuery(statusQuery)
  const { data: overview } = useQuery(overviewQuery)
  const traffic = useQuery(trafficQuery)
  const rates = traffic.isError ? undefined : traffic.data
  const latency = useQuery(latencyQuery)
  const external = useQuery(externalIpQuery).data
  const failure = error?.message

  // once for each failure, not again at each refetch failing as well
  useEffect(() => {
    if (failure) toast.error(`读取状态失败：${failure}`, { id: 'status-error' })
  }, [failure])

  const act = useSave((action: Action) => control(action), action => DONE[action], undefined, '操作失败')
  const busy = (action: Action) => act.isPending && act.variables === action

  if (!data)
    return (
      <div className="flex w-full max-w-[1120px] flex-col gap-6">
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    )

  const core = data.core
  const usable = core.installed && core.supported !== false && !core.installing
  const coreProblem = core.installing ? '正在安装' : !core.installed ? '未安装' : core.supported === false ? '版本过低' : null
  const net = overview?.network
  const connections = overview?.connections
  const proxy = latency.data?.proxy

  const controls = !data.enabled ? (
    <Button size="sm" disabled={act.isPending || !usable} onClick={() => act.mutate('enable')}>
      {busy('enable') && <Spinner />}
      启用并启动
    </Button>
  ) : data.running ? (
    <>
      <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => act.mutate('reload')}>
        {busy('reload') && <Spinner />}
        重载
      </Button>
      <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => act.mutate('stop')}>
        {busy('stop') && <Spinner />}
        停止
      </Button>
    </>
  ) : (
    <Button size="sm" disabled={act.isPending || !usable} onClick={() => act.mutate('start')}>
      {busy('start') && <Spinner />}
      启动
    </Button>
  )

  return (
    <div className="flex w-full max-w-[1120px] flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Figure small label="网络" value={net ? (PROTOCOLS[net.proto] ?? net.proto) : '-'} />
        <Figure small label="配置" value={data.profile_title} />
        <Figure small label="出站模式" value={data.clash_api ? modeName(data.clash_api.mode) : '-'} />
        <Figure small label="外部 IP" value={external?.address ?? '-'} />
      </div>

      <div className="grid items-stretch gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              延迟
              <Button variant="ghost" size="icon-xs" aria-label="重新测量延迟" disabled={latency.isFetching} onClick={() => latency.refetch()}>
                <RefreshCwIcon className={cn(latency.isFetching && 'animate-spin')} />
              </Button>
            </CardDescription>
            <CardTitle>
              <Figure label={proxy ? proxy.name : '代理'} value={ms(proxy?.ms)} unit="ms" />
            </CardTitle>
          </CardHeader>
          <CardContent className="mt-auto grid grid-cols-2 gap-4">
            <Figure small label="路由" value={ms(latency.data?.gateway?.ms)} unit="ms" />
            <Figure small label="DNS" value={ms(latency.data?.dns?.ms)} unit="ms" />
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-6">
          <SpeedCard title="上传" values={rates?.up ?? []} className="text-chart-4" />
          <SpeedCard title="下载" values={rates?.down ?? []} className="text-chart-2" />
        </div>

        <Card>
          <CardHeader>
            <CardDescription>活动连接</CardDescription>
            <CardTitle>
              <Figure label="" value={connections ? connections.count : '-'} />
            </CardTitle>
          </CardHeader>
          <CardContent className="mt-auto grid grid-cols-3 gap-4">
            <Figure small label="设备" value={connections ? connections.devices : '-'} />
            <Figure small label="路由器自身" value={connections ? connections.router : '-'} />
            <Figure small label="DHCP 设备" value={overview ? overview.dhcp_devices : '-'} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>运行状态</CardTitle>
            <CardAction className="flex gap-2">{controls}</CardAction>
          </CardHeader>
          <CardContent>
            <Rows
              rows={[
                {
                  label: '状态',
                  value: data.running ? (
                    <Badge variant="success-light">运行中</Badge>
                  ) : data.enabled ? (
                    <Badge variant="outline">未运行</Badge>
                  ) : (
                    <Badge variant="outline">未启用</Badge>
                  ),
                },
                { label: '运行时长', value: data.running && data.uptime != null ? uptimeText(data.uptime) : '-' },
                {
                  label: '出站模式',
                  value: data.clash_api ? <ModeSwitch {...data.clash_api} /> : '-',
                },
                { label: 'WAN', value: net ? <span className="font-mono">{[net.interface, net.device, net.address].filter(Boolean).join(' · ')}</span> : '-' },
                { label: '插件版本', value: <span className="font-mono">{data.version ?? '-'}</span> },
                ...(coreProblem
                  ? [
                      {
                        label: 'sing-box',
                        value: (
                          <span className="flex flex-wrap items-center gap-2">
                            <Badge variant={core.installing ? 'secondary' : 'destructive-light'}>{coreProblem}</Badge>
                            <Link to="/settings" className="text-primary hover:underline">
                              前往插件设置
                            </Link>
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
