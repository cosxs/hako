import { FieldSection } from '@/components/fields'
import { useClientRows, type ClientFieldsProps } from '@/hooks/use-client-rows'
import { isObject } from '@/lib/client-fields'
import { DEFAULT_FINGERPRINT, realityEnabled } from '@/lib/tls'

const fingerprints = Object.fromEntries([
  'chrome', 'firefox', 'edge', 'safari', '360', 'qq', 'ios', 'android', 'random', 'randomized',
  'chrome_psk', 'chrome_psk_shuffle', 'chrome_padding_psk_shuffle', 'chrome_pq', 'chrome_pq_psk',
].map(name => [name, name]))

export function UtlsFields(props: ClientFieldsProps) {
  const { value } = props
  const required = realityEnabled(value)
  const utls = isObject(value.utls) ? value.utls : {}
  const row = useClientRows({
    ...props,
    value: { ...value, utls: { ...utls, fingerprint: utls.fingerprint || DEFAULT_FINGERPRINT } },
  })
  return (
    <FieldSection title="uTLS">
      {row('enabled', required ? 'requiredSwitch' : 'switch', 'utls')}
      {(required || utls.enabled === true) && row('fingerprint', fingerprints, 'utls')}
    </FieldSection>
  )
}
