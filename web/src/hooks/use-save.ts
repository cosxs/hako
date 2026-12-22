import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { effectToast, untilApplied } from '@/lib/hako'

// Profile edits can also rewrite references in the device document. Avoid
// re-fetching static templates, OS device lists and subscription reports.
const affected = new Set(['profile', 'profiles', 'device', 'status', 'outbounds', 'latency', 'external-ip'])

export const saveKey = ['hako', 'save'] as const

export function useSave<T = void>(
  save: (values: T) => Promise<void>,
  done: string | ((values: T) => string),
  onSaved?: (values: T) => void,
  failure = '保存失败',
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: saveKey,
    mutationFn: (values: T) => untilApplied(() => save(values)),
    onSuccess: async ({ effect }, values) => {
      effectToast(typeof done === 'function' ? done(values) : done, effect)
      await queryClient.invalidateQueries({
        queryKey: ['hako'],
        predicate: ({ queryKey }) => affected.has(String(queryKey[1])),
      })
      onSaved?.(values)
    },
    onError: (error: Error) => toast.error(`${failure}：${error.message}`),
  })
}
