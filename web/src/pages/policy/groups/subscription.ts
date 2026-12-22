import { call } from '@/lib/ubus'

export async function updateGroup(profile: string, name: string) {
  const response = await call<{ result: boolean; changed: boolean; error?: string }>(
    'luci.hako', 'group_update', { profile, name },
  )
  if (!response.result) throw new Error(response.error || '策略组更新失败')
  return response
}

// when a subscription was last updated, as a time ago
export function ago(time: number) {
  const seconds = Math.max(0, Date.now() / 1000 - time)
  if (seconds < 60) return '刚刚'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return `${Math.floor(seconds / 86400)} 天前`
}
