export type AuthUser = { username: string; password: string }
export type AuthUserErrors = Record<number, Partial<Record<keyof AuthUser, string>>>

// The form adapter transports the native array as JSON. Invalid data must not
// be interpreted as a request to remove authentication.
export function readAuthUsers(raw: unknown): AuthUser[] | null {
  if (raw == null) return []
  if (typeof raw !== 'string') return null
  try {
    const users: unknown = JSON.parse(raw)
    if (!Array.isArray(users) || !users.every(user =>
      typeof user?.username === 'string' && typeof user?.password === 'string')) return null
    return users
  } catch {
    return null
  }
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
