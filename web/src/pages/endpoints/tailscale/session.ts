import { request } from '@/api/client'

type Status = {
  state?: string
  key_auth?: boolean
  auth_url?: string
  network?: string
  unavailable?: 'api' | 'stopped'
  error?: string
}

export type AuthAction = 'reauthenticate' | 'logout'

export function loginURL(raw?: string) {
  if (!raw || !/^https?:\/\//i.test(raw) || !URL.canParse(raw)) return
  const url = new URL(raw)
  if (!url.username && !url.password) return url.href
}

export async function tailscaleStatus(profile: string, id: string, signal?: AbortSignal) {
  const response = await request<Status>('tailscale_status', { profile, id }, { signal })
  if (!response.state && !response.unavailable) throw new Error('未获取到 Tailscale 状态')
  return { ...response, auth_url: loginURL(response.auth_url) }
}

export async function requestAuth(profile: string, id: string, action: AuthAction) {
  const response = await request<{ result?: boolean; pending?: boolean; error?: string }>(
    'tailscale_auth', { profile, id, action },
  )
  if (response.result) return 'done'
  if (action === 'reauthenticate' && response.pending) return 'pending'
  throw new Error('无法执行操作，请检查端点状态')
}
