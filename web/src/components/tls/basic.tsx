import { FieldSection, SingBoxDocs } from '@/components/fields'
import { choices, useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'

const TLS_VERSIONS = choices('1.0', '1.1', '1.2', '1.3')

type BasicProps = ClientFieldsProps & { required?: boolean }

export function TlsEnabled(props: BasicProps) {
  const row = useClientRows(props)
  return row('enabled', props.required ? 'requiredSwitch' : 'switch')
}

export function TlsBasic(props: BasicProps) {
  const row = useClientRows(props)
  return (
    <FieldSection title="TLS" action={<SingBoxDocs page="shared/tls" />}>
      <TlsEnabled {...props} />
      {row('engine', choices('go', 'apple', 'windows'))}
      {row('server_name')}
      {row('disable_sni', 'switch')}
      {row('insecure', 'switch')}
      {row('alpn', 'text', undefined, '协议')}
      {row('min_version', TLS_VERSIONS)}
      {row('max_version', TLS_VERSIONS)}
      {row('handshake_timeout')}
    </FieldSection>
  )
}
