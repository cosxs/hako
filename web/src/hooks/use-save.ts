import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { effectToast, untilApplied } from '@/lib/hako'

// Profile edits can also rewrite references in the device document. Avoid
// re-fetching static templates, OS device lists and subscription reports.
const affected = new Set(['profile', 'profiles', 'device', 'status', 'outbounds', 'latency', 'external-ip'])

type SaveOptions = { failure?: string; outbounds?: boolean; inbounds?: boolean; dns?: boolean }

export function invalidateProfile(client: QueryClient, { outbounds, inbounds }: SaveOptions = {}) {
  return client.invalidateQueries({
    queryKey: ['hako'],
    predicate: ({ queryKey }) => affected.has(String(queryKey[1]))
      || (!!outbounds && queryKey[1] === 'group-state')
      || (!!inbounds && queryKey[1] === 'settings'),
  })
}

export const saveKey = ['hako', 'save'] as const

export function useSave<T = void>(
  save: (values: T) => Promise<void>,
  done: string | null | ((values: T) => string),
  onSaved?: (values: T) => void,
  options: string | SaveOptions = {},
) {
  const queryClient = useQueryClient()
  const scope = typeof options === 'string' ? { failure: options } : options
  const failure = scope.failure ?? '保存失败'
  return useMutation({
    mutationKey: saveKey,
    mutationFn: (values: T) => untilApplied(() => save(values)),
    onSuccess: async ({ effect }, values) => {
      if (done) effectToast(typeof done === 'function' ? done(values) : done, effect)
      await invalidateProfile(queryClient, scope)
      onSaved?.(values)
    },
    onError: async (error: Error) => {
      toast.error(failure + '：' + error.message)
      // The editor retains its original draft. Reopening uses a fresh snapshot.
      const refresh = scope.inbounds ? ['device', 'profile', 'settings', 'inbound-users']
        : scope.outbounds ? ['profile', 'group-state'] : scope.dns ? ['profile'] : []
      await Promise.all(refresh.map(key =>
        queryClient.invalidateQueries({ queryKey: ['hako', key] }),
      ))
    },
  })
}
