import type { AuthUser } from '@/sing-box/inbound'

export type { AuthUser }
export type AuthUserErrors = Record<number, Partial<Record<keyof AuthUser, string>>>

// Invalid imported data must never be interpreted as disabled authentication.
export function readAuthUsers(raw: unknown): AuthUser[] | null {
  if (raw == null) return []
  if (!Array.isArray(raw) || !raw.every(user =>
    typeof user?.username === 'string' && typeof user?.password === 'string')) return null
  return raw
}

export function authUserErrors(users: AuthUser[]): AuthUserErrors {
  const errors: AuthUserErrors = {}
  const seen = new Set<string>()
  users.forEach(({ username, password }, index) => {
    const row: AuthUserErrors[number] = {}
    if (!username.trim()) row.username = '请填写用户名'
    else if (seen.has(username)) row.username = '用户名重复'
    else seen.add(username)
    if (!password) row.password = '请填写密码'
    if (row.username || row.password) errors[index] = row
  })
  return errors
}
