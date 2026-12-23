import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { OutboundReference } from '@/sing-box/shared/dial'
import type { GroupState } from '@/lib/groups'
import type { Profile } from '@/lib/profile'
import { request as rpc } from '@/api/client'
import type { memberDraft } from '@/pages/policy/groups/config'

type Report = { choices: OutboundReference[]; cached?: GroupState['nodes'][string]; filter_error?: string; error?: string }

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
    queryFn: ({ signal }) => rpc<Report>('group_state', { profile: profile.name, draft }, { signal }),
  })
}
