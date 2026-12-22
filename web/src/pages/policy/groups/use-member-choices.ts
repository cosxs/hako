import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { GroupState } from '@/lib/groups'
import type { Profile } from '@/lib/policy'
import { call } from '@/lib/ubus'
import type { memberDraft } from '@/pages/policy/groups/config'

type Report = { choices: string[]; cached?: GroupState['nodes'][string]; filter_error?: string; error?: string }

export function useMemberChoices(profile: Profile, value: ReturnType<typeof memberDraft>, type: string) {
  const dynamic = value.source || value.members.include_other_group.length || value.members.include_all_proxies
  const request = value.members.policy_regex_filter || (type === 'selector' && dynamic) ? JSON.stringify(value) : ''
  const [draft, setDraft] = useState(request)
  useEffect(() => {
    if (request === draft) return
    const timer = setTimeout(() => setDraft(request), 220)
    return () => clearTimeout(timer)
  }, [request, draft])

  return useQuery({
    queryKey: ['hako', 'group-state', profile.name, profile.revision, request],
    enabled: !!request && draft === request,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const result = await call<Report>('luci.hako', 'group_state', { draft })
      if (result.error) throw new Error(result.error)
      return result
    },
  })
}
