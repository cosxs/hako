import { FieldSection } from '@/components/fields'
import { useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'

export function ClientCertificate(props: ClientFieldsProps) {
  const row = useClientRows(props)
  return (
    <FieldSection title="客户端证书">
      {row('client_certificate_path')}
      {row('client_certificate', 'lines')}
      {row('client_key_path')}
      {row('client_key', 'lines')}
    </FieldSection>
  )
}
