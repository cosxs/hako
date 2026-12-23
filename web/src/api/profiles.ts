import { queryOptions } from '@tanstack/react-query'

import { request, save } from '@/api/client'
import { download } from '@/api/tasks'

export type ProfileSummary = { rules: number; nodes: number; subscriptions: number }
export type ProfileEntry = { name: string; title: string; type: 'remote' | 'local'; summary: ProfileSummary }

export const profilesQuery = queryOptions({
  queryKey: ['hako', 'profiles'],
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  queryFn: ({ signal }) => request<{ profile: string; revision: string; profiles: ProfileEntry[] }>('profile_list', {}, { signal }),
})

export const deleteProfile = (profile: string, revision: string) => save('profile_delete', { profile, revision })
export const switchProfile = (profile: string, revision: string) => save('profile_use', { profile, revision })
export const renameProfile = (profile: string, title: string, revision: string) => save('profile_rename', { profile, title, revision })
export const createProfile = (title: string, revision: string) => save('profile_create', { title, revision })
export const copyProfile = (source: string, title: string, revision: string) => save('profile_copy', { source, title, revision })
export const importProfile = (content: string, title: string, revision: string) => save('profile_import', { content, title, revision })
export const addRemote = (title: string, url: string, interval: string) => download('profile_remote', { title, url, interval })
export const refreshProfile = (profile: string) => download('profile_refresh', { profile })

type Document = { content: string; warnings?: string; revision?: string }

export async function viewProfile(profile: string, actual: boolean, signal?: AbortSignal) {
  return request<Document>(actual ? 'config_runtime' : 'config_preview', { profile }, { signal })
}

export async function sourceProfile(profile: string, device: boolean, signal?: AbortSignal) {
  const result = await request<Document & { revision: string }>('profile_export', { profile, device }, { signal })
  if (!result.revision) throw new Error('配置缺少版本，请重新读取')
  return result
}

export async function editProfile(scope: 'raw' | 'device', profile: string, content: string, revision?: string) {
  if (!revision) throw new Error('缺少版本信息，请重新读取')
  return save('config_save', { scope, profile, content, revision })
}
