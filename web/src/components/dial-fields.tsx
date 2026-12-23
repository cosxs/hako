import { useId } from 'react'

import type { OutboundReference } from '@/sing-box/shared/dial'
import { TagOptions } from '@/components/tag-options'
import { referenceTag } from '@/lib/outbound-reference'
import type { EndpointReference } from '@/lib/policy'
import { FieldPair, FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { FieldsDialog, FieldsDialogRow } from '@/components/fields-dialog'
import { changeOption, isObject, type ClientOptions, type OptionErrors } from '@/lib/client-fields'
import { dialErrors, resolverErrors, resolverTag } from '@/lib/dial'
import { STRATEGIES } from '@/lib/dns-choices'

type Choices = Record<string, string>
type FieldsProps = {
  value: ClientOptions
  onChange: (value: ClientOptions) => void
  errors?: OptionErrors
}

type RowProps = Omit<FieldsProps, 'errors'> & { id: string; invalid: boolean }

function useRows({ value, onChange, errors }: FieldsProps, nested = false) {
  const id = useId()
  const resolver = value.domain_resolver
  const fields = !nested ? value : isObject(resolver) ? resolver : { server: resolver }

  return function row(key: string, control: 'text' | 'number' | 'switch' | Choices = 'text') {
    const path = nested ? `domain_resolver.${key}` : key
    const raw = key === 'domain_resolver' ? resolverTag(value) : key === 'detour' ? referenceTag(value.detour as OutboundReference ?? '') : fields[key]

    function change(input: string | boolean | string[]) {
      if (Array.isArray(input)) return
      // Changing the server must not discard any other resolver options.
      const updated = key === 'domain_resolver' && input && isObject(resolver) ? { ...resolver, server: input } : input
      const next = changeOption(fields, key, updated, control === 'number')
      if (!nested) return onChange(next)
      onChange(changeOption(value, 'domain_resolver', Object.keys(next).length ? next : ''))
    }

    return (
      <OptionField
        id={`${id}-${path}`}
        label={key}
        value={control === 'switch' ? raw === true : Array.isArray(raw) ? raw.join('\n') : String(raw ?? '')}
        inputProps={key === 'bind_interface' ? { autoComplete: 'off', spellCheck: false } : undefined}
        choices={typeof control === 'object' ? control : undefined}
        clearLabel={key === 'detour' || key === 'domain_resolver' ? `清空 ${key}` : undefined}
        invalid={!!errors?.[path]}
        error={errors?.[path]}
        onChange={change}
      />
    )
  }
}

type DialChoices = {
  endpoints: EndpointReference[]
  outbounds: Choices
  resolvers: Choices
}

const resolverStrategies = { '': '默认', ...STRATEGIES }

export function ResolverRows({ nested, ...props }: FieldsProps & { nested?: boolean }) {
  const row = useRows(props, nested)
  return (
    <>
      <FieldPair>{row('strategy', resolverStrategies)}{row('timeout')}</FieldPair>
      <FieldPair>{row('disable_cache', 'switch')}{row('disable_optimistic_cache', 'switch')}</FieldPair>
      <FieldPair>{row('rewrite_ttl', 'number')}{row('client_subnet')}</FieldPair>
    </>
  )
}

export function DomainResolverDialog(props: Omit<FieldsProps, 'errors'> & { id: string }) {
  return (
    <FieldsDialog {...props} compact label="default_domain_resolver" validate={resolverErrors}>
      {(fields) => (
        <FieldSection title="default_domain_resolver" action={<SingBoxDocs page="shared/dial" />}>
          <ResolverRows {...fields} />
        </FieldSection>
      )}
    </FieldsDialog>
  )
}

export function DialFields({ outbounds, resolvers, endpoints, ...props }: FieldsProps & DialChoices) {
  const row = useRows(props)
  return (
    <div className="@container flex min-w-0 flex-col gap-5">
      <FieldSection title="拨号字段" action={<SingBoxDocs page="shared/dial" />}>
        <FieldPair>
          <div>
            {row('detour', outbounds)}
            <TagOptions field endpoints={endpoints} value={props.value.detour as OutboundReference ?? ''}
              onChange={value => props.onChange(changeOption(props.value, 'detour', value))} />
          </div>
          <div>{row('bind_interface')}</div>
        </FieldPair>
        <FieldPair>{row('domain_resolver', resolvers)}{row('connect_timeout')}</FieldPair>
        <FieldPair>{row('inet4_bind_address')}{row('inet6_bind_address')}</FieldPair>
        <FieldPair>{row('routing_mark', 'number')}{row('netns')}</FieldPair>
        <FieldPair>{row('reuse_addr', 'switch')}{row('disable_tcp_keep_alive', 'switch')}</FieldPair>
        <FieldPair>{row('tcp_keep_alive')}{row('tcp_keep_alive_interval')}</FieldPair>
        <FieldPair>{row('tcp_fast_open', 'switch')}{row('tcp_multi_path', 'switch')}</FieldPair>
        <FieldPair>{row('bind_address_no_port', 'switch')}{row('udp_fragment', 'switch')}</FieldPair>
      </FieldSection>
      {!!props.value.domain_resolver && (
        <FieldSection title="domain_resolver"><ResolverRows nested {...props} /></FieldSection>
      )}
    </div>
  )
}

export function DialFieldsRow({ outbounds, resolvers, endpoints, label = '拨号字段', ...props }: RowProps & DialChoices & { label?: string }) {
  return (
    <FieldsDialogRow {...props} label={label} validate={dialErrors}>
      {(fields) => <DialFields {...fields} outbounds={outbounds} resolvers={resolvers} endpoints={endpoints} />}
    </FieldsDialogRow>
  )
}
