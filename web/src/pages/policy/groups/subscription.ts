import { download } from '@/lib/backend'

export function updateGroup(profile: string, id: string) {
  return download('group_update', { profile, id })
}

// when a subscription was last updated, as a time ago
export function ago(time: number) {
  const seconds = Math.max(0, Date.now() / 1000 - time)
  if (seconds < 60) return '刚刚'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return `${Math.floor(seconds / 86400)} 天前`
}
