import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { discardEdits, invalidateProfile, refreshRuntime, saveKey, writeScope } from '@/api/cache'
import { HakoError } from '@/api/client'
import { trackApplication } from '@/api/runtime'

type SaveOptions = {
  failure?: string
  outbounds?: boolean
  onDiscard?: () => void
  background?: boolean
  onSynced?: () => void
}

export function reportWriteError(client: QueryClient, error: Error, message: string, discard?: () => void) {
  const conflict = error instanceof HakoError && ['revision_conflict', 'write_unknown'].includes(error.code)
  toast.error(message + '，' + error.message, conflict ? {
    duration: 15000,
    action: {
      label: '放弃草稿并重读',
      onClick: () => {
        discard?.()
        void discardEdits(client)
      },
    },
  } : undefined)
}

export function useSave<T = void>(
  save: (values: T) => Promise<unknown>,
  done: string | null | ((values: T) => string),
  onSaved?: (values: T) => void,
  options: string | SaveOptions = {},
) {
  const client = useQueryClient()
  const scope = typeof options === 'string' ? { failure: options } : options
  return useMutation({
    mutationKey: saveKey,
    scope: scope.background ? undefined : writeScope,
    mutationFn: save,
    onSuccess: async (_, values) => {
      if (done) toast.success(typeof done === 'function' ? done(values) : done)
      onSaved?.(values)
      trackApplication(client)
      if (scope.outbounds) void refreshRuntime(client)
      try {
        await invalidateProfile(client)
        scope.onSynced?.()
      } catch {
        toast.warning('已保存，但未能读取最新配置，请刷新后再编辑。')
      }
    },
    onError: (error: Error) => reportWriteError(client, error, scope.failure ?? '保存失败', scope.onDiscard ?? scope.onSynced),
  })
}
