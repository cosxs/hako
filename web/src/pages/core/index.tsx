import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { profileQuery } from '@/lib/policy'
import { ApiTab } from '@/pages/core/api'
import { DnsTab } from '@/pages/core/dns'
import { ExperimentalTab } from '@/pages/core/experimental'
import { HttpClientsTab } from '@/pages/core/http-clients'
import { LogTab } from '@/pages/core/log'
import { NtpTab } from '@/pages/core/ntp'

const TABS = {
  log: { label: '日志', component: LogTab },
  dns: { label: 'DNS', component: DnsTab },
  ntp: { label: 'NTP', component: NtpTab },
  http: { label: 'HTTP 客户端', component: HttpClientsTab },
  api: { label: 'sing-box API', component: ApiTab },
  experimental: { label: '实验性', component: ExperimentalTab },
}
type Tab = keyof typeof TABS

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
        <TabsList className="max-w-full flex-wrap">
          {Object.entries(TABS).map(([key, { label }]) => (
            <TabsTrigger key={key} value={key}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {!profile ? (
        <div className="flex w-full max-w-[1120px] flex-col gap-6">
          <Skeleton className="h-36 w-full rounded-lg" />
        </div>
      ) : (
        <ActiveTab profile={profile} />
      )}
    </div>
  )
}
