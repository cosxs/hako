import { useIsMutating, useQuery } from '@tanstack/react-query'
import { BookOpenIcon, SearchIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { saveKey } from '@/hooks/use-save'
import { profileQuery } from '@/lib/policy'
import { cn } from '@/lib/utils'
import { RuleSetList } from '@/pages/rules/rule-sets'
import { RouteRules } from '@/pages/rules/rules'
import { RouteSettings } from '@/pages/rules/settings'

type Tab = 'rules' | 'sets' | 'route'

export function RulesPage() {
  const { data: profile, error } = useQuery(profileQuery)
  const saving = useIsMutating({ mutationKey: saveKey }) > 0
  const [tab, setTab] = useState<Tab>('rules')
  const [search, setSearch] = useState({ rules: '', sets: '' })
  const [defaultsOpen, setDefaultsOpen] = useState(false)

  useEffect(() => {
    if (error) toast.error(`读取配置失败：${error.message}`, { id: 'rules-error' })
  }, [error])

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
          <TabsList>
            <TabsTrigger value="rules">规则</TabsTrigger>
            <TabsTrigger value="sets">规则集</TabsTrigger>
            <TabsTrigger value="route">设置</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab !== 'route' && (
          <div className="flex min-w-0 max-w-full items-center gap-2">
            {tab === 'rules' && (
              <Button type="button" variant="outline" size="sm" disabled={!profile || saving} onClick={() => setDefaultsOpen(true)}>
                <BookOpenIcon /> 内置路由规则
              </Button>
            )}
            <InputGroup className={cn('h-8 min-w-0', tab === 'rules' ? 'w-44 sm:w-52' : 'w-64')}>
              <InputGroupAddon><SearchIcon /></InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={tab === 'rules' ? '搜索规则' : '搜索规则集'}
                value={search[tab]}
                onChange={(event) => setSearch({ ...search, [tab]: event.target.value })}
              />
            </InputGroup>
          </div>
        )}
      </div>

      {tab === 'rules' && (
        <RouteRules key={profile?.name} profile={profile} search={search.rules} defaultsOpen={defaultsOpen}
          onCloseDefaults={(restored) => {
            setDefaultsOpen(false)
            if (restored) setSearch(current => ({ ...current, rules: '' }))
          }} />
      )}
      {tab === 'sets' && <RuleSetList key={profile?.name} profile={profile} search={search.sets} />}
      {tab === 'route' && profile && <RouteSettings profile={profile} />}
    </div>
  )
}
