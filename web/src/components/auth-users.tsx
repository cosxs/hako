import { EyeIcon, EyeOffIcon, PlusIcon, XIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { FieldSection } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import type { AuthUser, AuthUserErrors } from '@/lib/auth-users'

type AuthUsersProps = {
  value: AuthUser[] | null
  onChange: (users: AuthUser[]) => void
  errors?: AuthUserErrors
}

// A row must be removed explicitly. Empty input never disables authentication.
export function AuthUsers({ value, onChange, errors }: AuthUsersProps) {
  const id = useId()
  const [visible, setVisible] = useState<number | null>(null)
  const focusRow = useRef<number | null>(null)
  if (!value) return <p role="alert" className="text-sm text-destructive">无法读取 users，请检查本机 JSON 中的用户列表。</p>

  const update = (index: number, changes: Partial<AuthUser>) =>
    onChange(value.map((user, i) => i === index ? { ...user, ...changes } : user))
  const add = () => {
    focusRow.current = value.length
    onChange([...value, { username: '', password: '' }])
  }
  const remove = (index: number) => {
    setVisible(null)
    onChange(value.filter((_, i) => i !== index))
  }

  return (
    <FieldSection title="users" action={
      <Button type="button" variant="outline" size="sm" onClick={add}>
        <PlusIcon />添加用户
      </Button>
    }>
      {!value.length && <p className="py-3 text-[13px] text-muted-foreground">无需认证</p>}
      {value.map((user, index) => {
        const row = `${id}-${index}`
        const error = errors?.[index]
        const shown = visible === index
        const labelClass = `mb-1.5 block font-mono text-[13px] ${index ? 'sm:sr-only' : ''}`
        return (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_2rem] items-start gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem]">
            <div className="min-w-0">
              <label htmlFor={`${row}-name`} className={labelClass}>username</label>
              <Input id={`${row}-name`} value={user.username} aria-label={`username ${index + 1}`}
                ref={input => {
                  if (input && focusRow.current === index) {
                    focusRow.current = null
                    input.focus()
                  }
                }}
                autoComplete="off" autoCapitalize="none" spellCheck={false}
                aria-invalid={!!error?.username} aria-describedby={error?.username ? `${row}-name-error` : undefined}
                className="bg-background font-mono text-[13px]" onChange={e => update(index, { username: e.target.value })} />
              {error?.username && <p id={`${row}-name-error`} role="alert" className="mt-1 text-xs text-destructive">{error.username}</p>}
            </div>
            <div className="col-start-1 min-w-0 sm:col-start-2">
              <label htmlFor={`${row}-password`} className={labelClass}>password</label>
              <InputGroup className="bg-background">
                <InputGroupInput id={`${row}-password`} aria-label={`password ${index + 1}`} type={shown ? 'text' : 'password'}
                  value={user.password} onChange={e => update(index, { password: e.target.value })}
                  aria-invalid={!!error?.password} aria-describedby={error?.password ? `${row}-password-error` : undefined}
                  className="font-mono text-[13px]" autoComplete="new-password" autoCapitalize="none" spellCheck={false} />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" aria-label={`${shown ? '隐藏' : '显示'}密码 ${index + 1}`}
                    onClick={() => setVisible(shown ? null : index)}>
                    {shown ? <EyeOffIcon /> : <EyeIcon />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {error?.password && <p id={`${row}-password-error`} role="alert" className="mt-1 text-xs text-destructive">{error.password}</p>}
            </div>
            <Button type="button" variant="ghost" size="icon-sm" className={`col-start-2 row-start-1 mt-7 sm:col-start-3 ${index ? 'sm:mt-0.5' : ''}`}
              aria-label={`移除用户 ${index + 1}`} onClick={() => remove(index)}>
              <XIcon />
            </Button>
          </div>
        )
      })}
    </FieldSection>
  )
}
