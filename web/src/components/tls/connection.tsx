import { FieldSection } from '@/components/fields'
import { fragmentModes, spoofMethods, useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'

export function TlsConnection(props: ClientFieldsProps) {
  const row = useClientRows(props)
  return (
    <FieldSection title="连接">
      {row('cipher_suites', 'text', undefined, '密码套件')}
      {row('curve_preferences', 'text', undefined, '曲线')}
      {row('kernel_tx', 'switch')}
      {row('kernel_rx', 'switch')}
      {row('fragment', { '': '默认', ...fragmentModes })}
      {row('fragment_fallback_delay')}
      {row('spoof')}
      {row('spoof_method', { '': '默认', ...spoofMethods })}
    </FieldSection>
  )
}
