import { FieldSection } from '@/components/fields'
import { useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'

export function ServerCertificate(props: ClientFieldsProps) {
  const row = useClientRows(props)
  return (
    <FieldSection title="服务器证书">
      {row('certificate_path')}
      {row('certificate', 'lines')}
      {row('certificate_sha256', 'text', undefined, '证书指纹')}
      {row('certificate_public_key_sha256', 'text', undefined, '公钥指纹')}
    </FieldSection>
  )
}
