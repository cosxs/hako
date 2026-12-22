import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { effectToast, untilApplied } from '@/lib/hako'

export const API_INPUT_WIDTH = 'w-full @sm:w-2/3 @sm:max-w-[calc(100%-14.5rem)]'
export const URL_PATTERN = /^https?:\/\/\S+$/

export function invalid(meta: { isTouched: boolean; isValid: boolean }) {
  return meta.isTouched && !meta.isValid
}

export function useSave<T>(save: (values: T) => Promise<void>, done: string, onSaved?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: T) => untilApplied(() => save(values)),
    onSuccess: ({ effect }) => {
      effectToast(done, effect)
      const refresh = queryClient.invalidateQueries({ queryKey: ['hako'] })
      onSaved?.()
      return refresh
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })
}
