import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { profileQuery } from '@/api/config'
import { LogTab } from '@/pages/core/log'

const TABS = {
  log: { label: '日志', component: LogTab },
  dns: { label: 'DNS', component: lazy(() => import('./dns').then(m => ({ default: m.DnsTab }))) },
  ntp: { label: 'NTP', component: lazy(() => import('./ntp').then(m => ({ default: m.NtpTab }))) },
  http: { label: 'HTTP 客户端', component: lazy(() => import('./http-clients').then(m => ({ default: m.HttpClientsTab }))) },
  api: { label: 'sing-box API', component: lazy(() => import('./api').then(m => ({ default: m.ApiTab }))) },
  experimental: { label: '实验性', component: lazy(() => import('./experimental').then(m => ({ default: m.ExperimentalTab }))) },
}
type Tab = keyof typeof TABS

const placeholder = (
  <div className="flex w-full max-w-[1120px] flex-col gap-6">
    <Skeleton className="h-36 w-full rounded-lg" />
  </div>
)

export function CorePage() {
  const { data: profile, error } = useQuery(profileQuery)
  const [tab, setTab] = useState<Tab>('log')
  const ActiveTab = TABS[tab].component

  useEffect(() => {
    if (error) toast.error(`读取配置失败：${error.message}`, { id: 'core-error' })
  }, [error])

  return (
    <div className="flex flex-col gap-5">
      <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
        <TabsList className="max-w-full overflow-x-auto">
          {Object.entries(TABS).map(([key, { label }]) => (
            <TabsTrigger key={key} value={key}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <Suspense fallback={placeholder}>
        {profile ? <ActiveTab key={profile.name} profile={profile} /> : placeholder}
      </Suspense>
    </div>
  )
}
