import { CopyIcon, KeyRoundIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'

import { FieldPair, FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { SecretField } from '@/components/secret-field'
import { Field, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import type { OptionErrors } from '@/lib/client-fields'
import type { WireGuardValues } from '@/pages/endpoints/wireguard/config'

export function WireGuardFields({ value, setValue, errors, typeField, generating, generate, publicKey, clearPublicKey }: {
  value: WireGuardValues
  setValue: (next: WireGuardValues) => void
  errors: OptionErrors
  typeField: ReactNode
  generating: boolean
  generate: () => void
  publicKey: string
  clearPublicKey: () => void
}) {
  const row = (key: 'tag' | 'system' | 'name' | 'address' | 'mtu' | 'listen_port' | 'workers' | 'on_demand') => (
    <OptionField id={'wg-' + key} label={key} value={value[key]}
      inputProps={{ required: key === 'tag' || key === 'address', disabled: key === 'name' && !value.system, autoComplete: 'off', spellCheck: false }}
      inputType={key === 'mtu' || key === 'listen_port' || key === 'workers' ? 'number' : 'text'}
      itemLabel="地址" invalid={!!errors[key]} error={errors[key]} onChange={next => setValue({ ...value, [key]: next })} />
  )

  return (
    <FieldSection title="WireGuard" action={<SingBoxDocs page="endpoint/wireguard" />}>
      <FieldPair>{typeField}{row('tag')}</FieldPair>
      <FieldPair>{row('system')}{row('name')}</FieldPair>
      <FieldPair>{row('mtu')}{row('listen_port')}</FieldPair>
      <FieldPair>{row('workers')}{row('on_demand')}</FieldPair>
      <SecretField id="wg-private_key" label="private_key" secret="私钥" required
        value={value.private_key} error={errors.private_key} disabled={generating}
        onChange={next => { setValue({ ...value, private_key: next }); clearPublicKey() }}
        action={!value.private_key && (
          <InputGroupButton type="button" disabled={generating} onClick={generate}>
            {generating ? <Spinner /> : <KeyRoundIcon />}生成密钥
          </InputGroupButton>
        )} />
      {publicKey && (
        <Field>
          <FieldLabel htmlFor="wg-public_key">public_key</FieldLabel>
          <InputGroup>
            <InputGroupInput id="wg-public_key" value={publicKey} readOnly
              onFocus={event => event.target.select()} />
            <InputGroupAddon align="inline-end">
              <InputGroupButton type="button" size="icon-xs" aria-label="复制本机公钥" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(publicKey)
                  toast.success('已复制本机公钥')
                } catch {
                  document.getElementById('wg-public_key')?.focus()
                  toast.info('请手动复制已选中的公钥')
                }
              }}><CopyIcon /></InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
      )}
      {row('address')}
    </FieldSection>
  )
}
