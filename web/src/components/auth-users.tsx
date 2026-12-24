import { EyeIcon, EyeOffIcon, PlusIcon, XIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { FieldSection } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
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
      {!value.length && <FieldDescription>无需认证</FieldDescription>}
      {value.map((user, index) => {
        const row = `${id}-${index}`
        const error = errors?.[index]
        const shown = visible === index
        return (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_2rem] items-start gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem]">
            <Field data-invalid={!!error?.username}>
              <FieldLabel htmlFor={`${row}-name`} className={index ? 'sm:sr-only' : undefined}>username</FieldLabel>
              <Input id={`${row}-name`} value={user.username} aria-label={`username ${index + 1}`}
                ref={input => {
                  if (input && focusRow.current === index) {
                    focusRow.current = null
                    input.focus()
                  }
                }}
                autoComplete="off" autoCapitalize="none" spellCheck={false}
                aria-invalid={!!error?.username} aria-describedby={error?.username ? `${row}-name-error` : undefined} onChange={e => update(index, { username: e.target.value })} />
              {error?.username && <FieldError id={`${row}-name-error`}>{error.username}</FieldError>}
            </Field>
            <Field data-invalid={!!error?.password} className="col-start-1 sm:col-start-2">
              <FieldLabel htmlFor={`${row}-password`} className={index ? 'sm:sr-only' : undefined}>password</FieldLabel>
              <InputGroup>
                <InputGroupInput id={`${row}-password`} aria-label={`password ${index + 1}`} type={shown ? 'text' : 'password'}
                  value={user.password} onChange={e => update(index, { password: e.target.value })}
                  aria-invalid={!!error?.password} aria-describedby={error?.password ? `${row}-password-error` : undefined} autoComplete="new-password" autoCapitalize="none" spellCheck={false} />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" aria-label={`${shown ? '隐藏' : '显示'}密码 ${index + 1}`}
                    onClick={() => setVisible(shown ? null : index)}>
                    {shown ? <EyeOffIcon /> : <EyeIcon />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {error?.password && <FieldError id={`${row}-password-error`}>{error.password}</FieldError>}
            </Field>
            <Button type="button" variant="ghost" size="icon-sm" className={`col-start-2 row-start-1 mt-8 sm:col-start-3 ${index ? 'sm:mt-0.5' : ''}`}
              aria-label={`移除用户 ${index + 1}`} onClick={() => remove(index)}>
              <XIcon />
            </Button>
          </div>
        )
      })}
    </FieldSection>
  )
}
