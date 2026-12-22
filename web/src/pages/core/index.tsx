import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { profileQuery } from '@/lib/policy'
import { DnsTab } from '@/pages/core/dns'
import { ApiTab, ExperimentalTab, LogTab, NtpTab } from '@/pages/core/forms'
import { HttpClientsTab } from '@/pages/core/http-clients'

const TABS = { log: '日志', dns: 'DNS', ntp: 'NTP', http: 'HTTP 客户端', api: 'sing-box API', experimental: '实验性' }
type Tab = keyof typeof TABS

// the core settings of the profile in use, a tab for each object of the
// sing-box config the router uses, its settings shown at once
export function CorePage() {
  const profileResult = useQuery(profileQuery)
  const profile = profileResult.data
  const error = profileResult.error?.message
  const [tab, setTab] = useState<Tab>('log')

  // once for each failure, not again at each refetch failing as well
  useEffect(() => {
    if (error) toast.error(`读取配置失败：${error}`, { id: 'core-error' })
  }, [error])

  return (
    <div className="flex flex-col gap-5">
      <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
        <TabsList className="max-w-full flex-wrap">
          {(Object.keys(TABS) as Tab[]).map((key) => (
            <TabsTrigger key={key} value={key}>
              {TABS[key]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {!profile ? (
        <div className="flex w-full max-w-[1120px] flex-col gap-6">
          <Skeleton className="h-36 w-full rounded-lg" />
        </div>
      ) : tab === 'experimental' ? (
        <ExperimentalTab profile={profile} />
      ) : tab === 'log' ? (
        <LogTab profile={profile} />
      ) : tab === 'dns' ? (
        <DnsTab profile={profile} />
      ) : tab === 'ntp' ? (
        <NtpTab profile={profile} />
      ) : tab === 'http' ? (
        <HttpClientsTab profile={profile} />
      ) : (
        <ApiTab profile={profile} />
      )}
    </div>
  )
}
